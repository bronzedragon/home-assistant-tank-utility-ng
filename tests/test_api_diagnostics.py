"""Offline tests using a simulated client; no Tank Utility requests are made."""
import importlib.util
from pathlib import Path
import sys
import types
import unittest
from unittest.mock import patch


class AuthFailed(Exception):
    pass


class Response:
    def __init__(self, status, body, headers=None):
        self.status = status
        self.body = body
        self.headers = headers or {}

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def text(self):
        return self.body


class SequenceSession:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.requests = 0

    def get(self, *args, **kwargs):
        self.requests += 1
        return self.responses.pop(0)


class Session:
    def __init__(self, response):
        self.response = response

    def get(self, *args, **kwargs):
        return self.response


def load_api():
    """Load the client while replacing network and HA modules with test doubles."""
    root = Path(__file__).resolve().parents[1] / "custom_components/tank_utility_ng"
    package = types.ModuleType("test_tank_ng")
    package.__path__ = [str(root)]
    ha = types.ModuleType("homeassistant")
    helpers = types.ModuleType("homeassistant.helpers")
    http = types.ModuleType("homeassistant.helpers.aiohttp_client")
    http.async_get_clientsession = lambda hass: hass
    exceptions = types.ModuleType("homeassistant.exceptions")
    exceptions.ConfigEntryAuthFailed = AuthFailed
    aiohttp = types.ModuleType("aiohttp")
    aiohttp.BasicAuth = lambda *args: object()
    with patch.dict(sys.modules, {
        "test_tank_ng": package,
        "homeassistant": ha,
        "homeassistant.helpers": helpers,
        "homeassistant.helpers.aiohttp_client": http,
        "homeassistant.exceptions": exceptions,
        "aiohttp": aiohttp,
    }):
        spec = importlib.util.spec_from_file_location("test_tank_ng.api", root / "api.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
    return module


class ApiDiagnosticsTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.api = load_api()
        self.session = Session(Response(200, '{"token":"TEST_SECRET_SENTINEL"}'))
        self.client = self.api.TankUtilityClient(
            self.session, {"email": "example.invalid", "password": "TEST_PASSWORD"}
        )

    async def test_authentication_timestamp_and_safe_logs(self):
        with self.assertLogs(self.api._LOGGER, level="DEBUG") as captured:
            await self.client.async_authenticate()
        self.assertIsNotNone(self.client.last_successful_authentication)
        self.assertNotIn("TEST_SECRET_SENTINEL", "\n".join(captured.output))
        self.assertNotIn("TEST_PASSWORD", "\n".join(captured.output))

    async def test_device_response_body_not_logged(self):
        self.client._token = "TEST_SESSION"
        self.session.response = Response(200, '{"devices":["TEST_DEVICE"]}')
        with self.assertLogs(self.api._LOGGER, level="DEBUG") as captured:
            self.assertEqual(await self.client.async_list_devices(), ["TEST_DEVICE"])
        logged = "\n".join(captured.output)
        self.assertNotIn("TEST_SESSION", logged)
        self.assertNotIn("TEST_DEVICE", logged)

    async def test_invalid_authentication_response(self):
        self.session.response = Response(200, '{"message":"error"}')
        with self.assertRaisesRegex(RuntimeError, "Invalid Tank Utility authentication response"):
            await self.client.async_authenticate()
        self.assertIsNone(self.client.last_successful_authentication)
        self.assertIsNone(self.client._token)

    async def test_http_failure_is_status_only(self):
        self.client._token = "TEST_SESSION"
        self.session.response = Response(429, "TEST_PRIVATE_BODY")
        with self.assertRaisesRegex(RuntimeError, "rate limit") as caught:
            await self.client.async_list_devices()
        self.assertNotIn("TEST_PRIVATE_BODY", str(caught.exception))
        self.assertNotIn("TEST_SESSION", str(caught.exception))

    async def test_expired_session_renews_once(self):
        session = SequenceSession(
            Response(401, "expired"),
            Response(200, '{"token":"NEW_TEST_SESSION"}'),
            Response(200, '{"device":{"capacity":320}}'),
        )
        self.client._session = session
        self.client._token = "OLD_TEST_SESSION"
        self.assertEqual(await self.client.async_get_device("test"), {"device":{"capacity":320}})
        self.assertEqual(session.requests, 3)
        self.assertIsNotNone(self.client.last_successful_authentication)

    async def test_repeated_401_does_not_loop(self):
        session = SequenceSession(
            Response(401, "expired"),
            Response(200, '{"token":"NEW_TEST_SESSION"}'),
            Response(401, "rejected"),
        )
        self.client._session = session
        self.client._token = "OLD_TEST_SESSION"
        with self.assertRaises(AuthFailed):
            await self.client.async_list_devices()
        self.assertEqual(session.requests, 3)
        self.assertIsNone(self.client._token)

    async def test_403_is_not_retried(self):
        session = SequenceSession(Response(403, "denied"))
        self.client._session = session
        self.client._token = "TEST_SESSION"
        with self.assertRaises(AuthFailed):
            await self.client.async_list_devices()
        self.assertEqual(session.requests, 1)
        self.assertIsNone(self.client._token)

    async def test_rate_limit_is_not_retried(self):
        session = SequenceSession(Response(429, "limited"))
        self.client._session = session
        self.client._token = "TEST_SESSION"
        with self.assertRaises(RuntimeError):
            await self.client.async_list_devices()
        self.assertEqual(session.requests, 1)

    async def test_rate_limit_header_is_preserved_without_retry(self):
        session = SequenceSession(Response(429, "private response", {"Retry-After": "14400"}))
        self.client._session = session
        self.client._token = "TEST_SESSION"
        with self.assertRaises(self.api.TransientApiError) as caught:
            await self.client.async_list_devices()
        self.assertEqual(caught.exception.reason, "rate_limited")
        self.assertEqual(caught.exception.retry_after, 14400)
        self.assertEqual(session.requests, 1)
        self.assertNotIn("private response", str(caught.exception))

    async def test_auth_rate_limit_stops_without_body_or_retry(self):
        class UnreadableResponse(Response):
            async def text(self):
                raise AssertionError("Do not read rate-limited response body")
        session = SequenceSession(UnreadableResponse(429, "private response", {"Retry-After": "7200"}))
        self.client._session = session
        with self.assertRaises(self.api.TransientApiError) as caught:
            await self.client.async_authenticate()
        self.assertEqual(caught.exception.retry_after, 7200)
        self.assertEqual(session.requests, 1)

    async def test_server_error_is_transient(self):
        session = SequenceSession(Response(503, "private response", {"Retry-After": "3600"}))
        self.client._session = session
        self.client._token = "TEST_SESSION"
        with self.assertRaises(self.api.TransientApiError) as caught:
            await self.client.async_get_device("test")
        self.assertEqual(caught.exception.reason, "service_unavailable")
        self.assertEqual(caught.exception.retry_after, 3600)
        self.assertEqual(session.requests, 1)

    async def test_other_client_error_does_not_trigger_transient_backoff(self):
        session = SequenceSession(Response(400, "private response"))
        self.client._session = session
        self.client._token = "TEST_SESSION"
        with self.assertRaises(RuntimeError) as caught:
            await self.client.async_list_devices()
        self.assertNotIsInstance(caught.exception, self.api.TransientApiError)
        self.assertEqual(session.requests, 1)

    async def test_authentication_failure_clears_cached_session(self):
        self.client._token = "TEST_SESSION"
        self.session.response = Response(401, "TEST_PRIVATE_BODY")
        with self.assertRaises(AuthFailed):
            await self.client.async_list_devices()
        self.assertIsNone(self.client._token)


if __name__ == "__main__":
    unittest.main()
