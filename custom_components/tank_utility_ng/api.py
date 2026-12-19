from __future__ import annotations

import json
from datetime import datetime, timezone
import logging
from typing import Any

import aiohttp

from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.exceptions import ConfigEntryAuthFailed

from .const import API_BASE, ENDPOINT_TOKEN, ENDPOINT_DEVICES
from .backoff import TransientApiError, parse_retry_after

_LOGGER = logging.getLogger(__name__)

def _maybe_json(text: str) -> Any:
    try:
        return json.loads(text)
    except Exception:
        return None

class TankUtilityClient:
    def __init__(self, hass, data: dict[str, Any]):
        self.hass = hass
        self.email = data.get("email")
        self.password = data.get("password")
        self._token: str | None = data.get("token")
        self._session = async_get_clientsession(hass)
        self.last_successful_authentication: datetime | None = None

    @staticmethod
    def _check_status(response) -> None:
        # Avoid ClientResponseError: its URL may contain session information.
        if not 200 <= response.status < 300:
            if response.status == 429 or 500 <= response.status < 600:
                reason = "rate_limited" if response.status == 429 else "service_unavailable"
                retry_after = parse_retry_after(
                    response.headers.get("Retry-After"), datetime.now(timezone.utc)
                )
                raise TransientApiError(reason, retry_after)
            raise RuntimeError(f"Tank Utility HTTP status {response.status}")

    async def async_authenticate(self) -> str:
        auth = aiohttp.BasicAuth(self.email, self.password)
        url = f"{API_BASE}{ENDPOINT_TOKEN}"
        _LOGGER.debug("Requesting Tank Utility session")

        async with self._session.get(url, auth=auth) as resp:
            _LOGGER.debug("Token response status=%s", resp.status)

            if resp.status in (401, 403):
                raise ConfigEntryAuthFailed("Invalid credentials")
            self._check_status(resp)

            body_text = await resp.text()
            js = _maybe_json(body_text)
            if isinstance(js, dict) and js.get("token"):
                self._token = js["token"]
                self.last_successful_authentication = datetime.now(timezone.utc)
                return self._token

            if isinstance(js, (dict, list)):
                raise RuntimeError("Invalid Tank Utility authentication response")
            if js is not None and not isinstance(js, str):
                raise RuntimeError("Invalid Tank Utility authentication response")
            token = body_text.strip().strip('"').strip("'")
            if not token:
                raise RuntimeError("No token in response")
            self._token = token
            self.last_successful_authentication = datetime.now(timezone.utc)
            return token

    async def _ensure_token(self) -> str:
        if self._token:
            return self._token
        return await self.async_authenticate()

    async def _read(self, path: str):
        """Fetch configured account data; permit one renewal for an expired session."""
        for attempt in range(2):
            token = await self._ensure_token()
            url = f"{API_BASE}{path}?token={token}"
            async with self._session.get(url) as resp:
                _LOGGER.debug("Tank Utility data response status=%s", resp.status)
                if resp.status in (401, 403):
                    self._token = None
                    if resp.status == 403 or attempt == 1:
                        raise ConfigEntryAuthFailed("Tank Utility authentication required")
                else:
                    self._check_status(resp)
                    return _maybe_json(await resp.text())
            # A 401 can mean the existing session expired. The response has
            # been released; renew once using the configured account credentials.
            _LOGGER.debug("Tank Utility session expired; renewing once")

    async def async_list_devices(self) -> list[str]:
        _LOGGER.debug("Listing configured Tank Utility devices")
        js = await self._read(ENDPOINT_DEVICES)
        if isinstance(js, list):
            return [str(x) for x in js]
        if isinstance(js, dict):
            devices = js.get("devices") or js.get("deviceIds") or []
            if isinstance(devices, list):
                return [str(x) for x in devices]
        raise RuntimeError("Unexpected devices response format")

    async def async_get_device(self, device_id: str) -> dict[str, Any]:
        _LOGGER.debug("Fetching configured tank reading")
        js = await self._read(f"{ENDPOINT_DEVICES}/{device_id}")
        if isinstance(js, dict):
            return js
        raise RuntimeError("Unexpected device response format")
