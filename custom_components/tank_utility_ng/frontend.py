from __future__ import annotations

import logging
from pathlib import Path

from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant

_LOGGER = logging.getLogger(__name__)

FRONTEND_URL = "/tank_utility_ng/frontend"
CARD_URL = f"{FRONTEND_URL}/tank-utility-ng-gauge.js"
ANALYTICS_CARD_URL = f"{FRONTEND_URL}/tank-utility-ng-analytics.js"
CARD_URLS = (CARD_URL, ANALYTICS_CARD_URL)
FRONTEND_DIR = Path(__file__).parent / "frontend"


async def async_register_frontend(hass: HomeAssistant) -> None:
    """Serve and register the bundled Tank Utility NG Lovelace cards."""
    await hass.http.async_register_static_paths(
        [StaticPathConfig(FRONTEND_URL, str(FRONTEND_DIR), False)]
    )

    lovelace_data = hass.data.get("lovelace")
    if lovelace_data is None:
        _LOGGER.debug("Lovelace is not loaded; bundled card resources were not auto-registered")
        return

    resources = getattr(lovelace_data, "resources", None)
    if resources is None or not callable(getattr(resources, "async_create_item", None)):
        _LOGGER.debug("For YAML-managed Lovelace resources, add each bundled card URL as a module")
        return

    if not resources.loaded:
        await resources.async_load()

    existing = {item.get("url", "").split("?", 1)[0] for item in resources.async_items()}
    for url in CARD_URLS:
        if url not in existing:
            try:
                await resources.async_create_item({"res_type": "module", "url": url})
            except Exception:
                # A failed dashboard resource registration must not stop monitoring.
                _LOGGER.warning("Could not register bundled card %s; add it manually as a module", url)
            else:
                _LOGGER.info("Registered bundled Tank Utility NG Lovelace resource %s", url)

