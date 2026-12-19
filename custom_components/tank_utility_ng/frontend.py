from __future__ import annotations

import json
import logging
from pathlib import Path
from urllib.parse import quote, urlsplit

from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant

_LOGGER = logging.getLogger(__name__)

FRONTEND_URL = "/tank_utility_ng/frontend"
CARD_URL = f"{FRONTEND_URL}/tank-utility-ng-gauge.js"
ANALYTICS_CARD_URL = f"{FRONTEND_URL}/tank-utility-ng-analytics.js"
CARD_URLS = (CARD_URL, ANALYTICS_CARD_URL)
FRONTEND_DIR = Path(__file__).parent / "frontend"


def _installed_version() -> str:
    """Read the installed integration manifest, not a separately maintained version."""
    version = json.loads((FRONTEND_DIR.parent / "manifest.json").read_text(
        encoding="utf-8"
    ))["version"]
    if not isinstance(version, str) or not version:
        raise ValueError("Missing integration version")
    return version


def _local_path(url: object) -> str | None:
    if not isinstance(url, str) or not url.startswith("/") or url.startswith("//"):
        return None
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    return parts.path if not parts.scheme and not parts.netloc else None


def _warn_legacy_resources(items: list[dict]) -> None:
    filenames = {url.rsplit("/", 1)[-1] for url in CARD_URLS}
    for item in items:
        path = _local_path(item.get("url"))
        if (path and path.startswith(("/local/", "/hacsfiles/"))
                and path.rsplit("/", 1)[-1] in filenames):
            _LOGGER.warning(
                "Obsolete standalone Tank Utility NG resource %s may conflict "
                "with the bundled card; remove it manually after checking dashboards",
                path,
            )


async def async_register_frontend(hass: HomeAssistant) -> None:
    """Serve bundled cards and reconcile integration-owned Lovelace resources."""
    await hass.http.async_register_static_paths(
        [StaticPathConfig(FRONTEND_URL, str(FRONTEND_DIR), False)]
    )

    lovelace_data = hass.data.get("lovelace")
    resources = getattr(lovelace_data, "resources", None)
    if resources is None:
        _LOGGER.debug("Lovelace is not loaded; bundled resources were not registered")
        return

    try:
        version = await hass.async_add_executor_job(_installed_version)
        suffix = f"?v={quote(version, safe='')}"
        if not resources.loaded:
            await resources.async_load()
            resources.loaded = True
        items = list(resources.async_items() or [])
        _warn_legacy_resources(items)
    except Exception:
        _LOGGER.warning("Could not inspect Tank Utility NG Lovelace resources")
        return

    if not all(callable(getattr(resources, name, None)) for name in (
        "async_create_item", "async_update_item", "async_delete_item"
    )):
        _LOGGER.debug(
            "For YAML-managed Lovelace resources, configure these modules: %s",
            ", ".join(url + suffix for url in CARD_URLS),
        )
        return

    for path in CARD_URLS:
        target = path + suffix
        matches = [item for item in items if _local_path(item.get("url")) == path]
        try:
            if not matches:
                await resources.async_create_item({"res_type": "module", "url": target})
                continue

            # Prefer a current module and retain its resource ID. Only exact
            # integration-owned local paths are candidates for deduplication.
            keeper = next((item for item in matches
                           if item.get("url") == target
                           and item.get("type") == "module"), matches[0])
            if keeper.get("url") != target or keeper.get("type") != "module":
                await resources.async_update_item(
                    keeper["id"], {"url": target, "res_type": "module"}
                )
            # Do not delete any duplicates if the keeper update failed.
            for item in matches:
                if item["id"] != keeper["id"]:
                    await resources.async_delete_item(item["id"])
                    _LOGGER.info("Removed duplicate bundled Tank Utility NG resource %s", path)
        except Exception:
            # Monitoring must remain functional if the resource collection fails.
            _LOGGER.warning(
                "Could not reconcile bundled card %s; verify Lovelace resources manually",
                path,
            )
