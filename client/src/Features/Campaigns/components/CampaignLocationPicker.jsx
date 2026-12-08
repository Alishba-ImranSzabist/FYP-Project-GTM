import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, MapPin, Plus, Search, X } from "lucide-react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import Button from "../../../Shared_Components/Button";
import { CAMPAIGN_LIMITS } from "../campaignConfig";
import { INITIAL_AREAS, matchesAreaPrefix } from "../campaignLocationSuggestions";
import { PAKISTAN_CITIES } from "../pakistanCities";
import "./CampaignLocationPicker.css";

const PAKISTAN_BOUNDS = L.latLngBounds([23.6, 60.8], [37.2, 77.9]);
const GEOCODER = (import.meta.env.VITE_CAMPAIGN_NOMINATIM_URL || "https://nominatim.openstreetmap.org").replace(/\/$/, "");
const BASEMAP_TILES = import.meta.env.VITE_CAMPAIGN_MAP_TILES || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const CITY_CENTERS = {
  ...PAKISTAN_CITIES,
  Karachi: [24.86, 67.01], Lahore: [31.55, 74.34], Islamabad: [33.69, 73.05],
  Rawalpindi: [33.60, 73.05], Faisalabad: [31.42, 73.09], Multan: [30.20, 71.47],
  Peshawar: [34.01, 71.58], Quetta: [30.18, 66.98], Hyderabad: [25.38, 68.37],
  Sukkur: [27.71, 68.85],
};
const CITY_NAMES = Object.keys(CITY_CENTERS).sort((a, b) => a.localeCompare(b));
const normalizeCity = (name) => name.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const CITY_NAME_ALIASES = {
  "کراچی": "Karachi", "لاہور": "Lahore", "اسلام آباد": "Islamabad",
  "راولپنڈی": "Rawalpindi", "فیصل آباد": "Faisalabad", "ملتان": "Multan",
  "پشاور": "Peshawar", "کوئٹہ": "Quetta", "حیدرآباد": "Hyderabad",
  "حیدر آباد": "Hyderabad", "سکھر": "Sukkur",
};

function initialMatches(prefix, city) {
  if (!prefix) return [];
  return INITIAL_AREAS.filter((area) =>
    (!city || area.city === city) && matchesAreaPrefix(area.name, prefix)
  );
}

const cityFrom = (address) => address.city || address.town || address.village || address.municipality || "";
let nextGeocoderRequest = 0;

async function geocode(endpoint, params, signal) {
  const scheduledAt = Math.max(Date.now(), nextGeocoderRequest);
  nextGeocoderRequest = scheduledAt + 1100;
  if (scheduledAt > Date.now()) await new Promise((resolve) => window.setTimeout(resolve, scheduledAt - Date.now()));
  const search = new URLSearchParams({ format: "jsonv2", addressdetails: "1", "accept-language": "en,ur", ...params });
  const response = await fetch(`${GEOCODER}/${endpoint}?${search}`, { signal });
  if (response.status === 404 && endpoint === "reverse") return [];
  if (!response.ok) throw new Error("Location lookup failed");
  const result = await response.json();
  return Array.isArray(result) ? result : result.error ? [] : [result];
}

function getAreas(results, reverse) {
  const areas = new Map();
  for (const result of results) {
    const address = result.address || {};
    if (address.country_code !== "pk") continue;
    const lat = Number(result.lat);
    const lng = Number(result.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !PAKISTAN_BOUNDS.contains([lat, lng])) continue;

    const addressCity = cityFrom(address);
    const city = CITY_NAME_ALIASES[addressCity] || addressCity;
    const name = reverse
      ? address.neighbourhood || address.quarter || address.suburb || address.city_district || address.hamlet || address.road || result.name || city
      : result.name;
    if (!name) continue;
    const label = city && city !== name ? `${name}, ${city}` : name;
    const key = label.toLowerCase();
    if (!areas.has(key)) areas.set(key, { key, name, city, label, lat, lng });
  }
  return [...areas.values()];
}

export default function CampaignLocationPicker({
  locations,
  onAdd,
  onBack,
  limits = CAMPAIGN_LIMITS,
  backLabel = "Back to campaign",
}) {
  const [query, setQuery] = useState("");
  const [cityFilter, setCityFilter] = useState("");
  const [cityCenter, setCityCenter] = useState(null);
  const [citySearch, setCitySearch] = useState("");
  const [wholeCity, setWholeCity] = useState("");
  const [cityError, setCityError] = useState("");
  const [cityBusy, setCityBusy] = useState(false);
  const cityRequest = useRef(null);
  useEffect(() => () => cityRequest.current?.abort("unmounted"), []);
  const [areas, setAreas] = useState([]);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [tileError, setTileError] = useState(false);
  const heading = useRef(null);
  const container = useRef(null);
  const map = useRef(null);
  const request = useRef(null);
  const searchInput = useRef(null);
  const cache = useRef(new Map());
  const markers = useRef(null);

  async function lookup(endpoint, params, city = "", prefix = "") {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const cacheKey = `${endpoint}?${new URLSearchParams(params)}`;

    setBusy(true);
    setMessage("");
    setSelected(null);
    const timeout = window.setTimeout(() => controller.abort("timeout"), 10000);
    try {
      let matches = cache.current.get(cacheKey);
      if (!matches) {
        matches = getAreas(await geocode(endpoint, params, controller.signal), endpoint === "reverse");
        cache.current.set(cacheKey, matches);
      }
      if (request.current !== controller) return;

      if (prefix) {
        const suggestions = new Map(matches.map((area) => [area.key, area]));
        for (const area of initialMatches(prefix, city)) {
          if (!suggestions.has(area.key)) suggestions.set(area.key, area);
        }
        matches = [...suggestions.values()];
      }
      setAreas(matches);
      if (!matches.length) {
        setMessage(endpoint === "reverse" ? "No named area was found at this point. Try a nearby street or search by name." : city
          ? `No matching areas in ${city}. Try a nearby neighbourhood or a different spelling.`
          : "No matching areas in Pakistan. Try an area name like Saddar, or choose a city to narrow the results.");
        return;
      }
      if (endpoint === "reverse") {
        setSelected(matches[0]);
      } else {
        map.current.fitBounds(matches.map(({ lat, lng }) => [lat, lng]), { padding: [34, 34], maxZoom: 14 });
      }
    } catch {
      if (request.current === controller) setMessage("Area search is unavailable right now. Try again.");
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
    heading.current.focus({ preventScroll: true });
    const instance = L.map(container.current, {
      minZoom: 5,
      maxBounds: PAKISTAN_BOUNDS,
      maxBoundsViscosity: 1,
    }).setView([30.1, 69.2], 5);
    map.current = instance;
    markers.current = L.layerGroup().addTo(instance);

    L.tileLayer(BASEMAP_TILES, {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      maxNativeZoom: 19,
      maxZoom: 19,
      noWrap: true,
      referrerPolicy: "strict-origin-when-cross-origin",
    })
      .on("tileerror", () => setTileError(true))
      .on("tileload", () => setTileError(false))
      .addTo(instance);

    instance.on("click", ({ latlng }) => {
      if (!PAKISTAN_BOUNDS.contains(latlng) || instance.getZoom() < 12) {
        setMessage("Zoom in to a neighbourhood or search for an area by name.");
        return;
      }
      lookup("reverse", { lat: latlng.lat.toFixed(5), lon: latlng.lng.toFixed(5), zoom: "17" });
    });

    return () => {
      const pending = request.current;
      request.current = null;
      pending?.abort();
      instance.remove();
    };
  }, []);

  useEffect(() => {
    const layer = markers.current;
    layer.clearLayers();
    const pins = selected && !areas.some(({ key }) => key === selected.key) ? [...areas, selected] : areas;
    for (const area of pins) {
      const active = area.key === selected?.key;
      const icon = L.divIcon({
        className: `cmp-map-pin${active ? " is-selected" : ""}`,
        iconSize: [26, 30],
        iconAnchor: [13, 30],
      });
      const label = document.createElement("span");
      label.textContent = area.name;
      L.marker([area.lat, area.lng], { icon, title: area.label, zIndexOffset: active ? 500 : 0 })
        .bindTooltip(label, {
          className: "cmp-map-result-label",
          direction: "top",
          offset: [0, -30],
          opacity: 1,
          permanent: active || areas.length === 1,
          pane: "popupPane",
        })
        .on("click", () => chooseArea(area))
        .addTo(layer);
    }
    if (selected) map.current.setView([selected.lat, selected.lng], Math.max(map.current.getZoom(), 14));
  }, [areas, selected]);

  const searchAreas = (value, city) => {
    const term = value.trim().replace(/^sadar\b/i, "Saddar");
    if (!term) return;
    const [lat, lon] = cityCenter || [];
    const hasCity = Number.isFinite(lat) && Number.isFinite(lon);
    lookup("search", { q: term, countrycodes: "pk", limit: "15", ...(hasCity && {
      viewbox: [lon - .18, lat + .13, lon + .18, lat - .13].join(","), bounded: "1",
    }) }, city, term);
  };

  const updateSearch = (value, city) => {
    const pending = request.current;
    request.current = null;
    pending?.abort();
    setBusy(false);
    setAreas(initialMatches(value.trim().toLowerCase(), city));
    setSelected(null);
    setMessage("");
  };

  const handleSearch = (event) => {
    event.preventDefault();
    if (request.current) return;
    searchAreas(query, cityFilter);
  };

  const chooseArea = (area) => {
    const pending = request.current;
    request.current = null;
    pending?.abort();
    setBusy(false);
    setMessage("");
    setSelected(area);
  };

  function selectCity(city, center = CITY_CENTERS[city] || null) {
    setCityFilter(city);
    setCityCenter(center);
    setWholeCity(city);
    setCityError("");
    setCitySearch("");
    updateSearch(query, city);
    map.current.setView(center || [30.1, 69.2], center ? 12 : 5);
  }

  async function findCity(name, useCity) {
    if (name.length < 2 || cityBusy) return;
    setCityError("");
    const local = CITY_NAMES.find((city) => normalizeCity(city) === normalizeCity(name));
    if (local) {
      useCity(local, CITY_CENTERS[local]);
      return;
    }

    const controller = new AbortController();
    cityRequest.current = controller;
    setCityBusy(true);
    const timeout = window.setTimeout(() => controller.abort("timeout"), 10000);
    try {
      const results = await geocode("search", { q: name, countrycodes: "pk", limit: "10", namedetails: "1" }, controller.signal);
      if (controller.signal.aborted) return;
      const match = results.find((result) => result.address?.country_code === "pk" &&
        ["city", "town", "village", "municipality"].includes(result.addresstype) &&
        [result.name, result.namedetails?.["name:en"]].some((value) => typeof value === "string" && normalizeCity(value) === normalizeCity(name)));
      const center = match && [Number(match.lat), Number(match.lon)];
      if (center?.every(Number.isFinite) && PAKISTAN_BOUNDS.contains(center)) useCity(match.namedetails?.["name:en"] || match.name, center);
      else setCityError("No matching city in Pakistan. Check the spelling or choose a city from the list.");
    } catch {
      if (!controller.signal.aborted || controller.signal.reason === "timeout") {
        setCityError("City search is unavailable. Try again or choose a city from the list.");
      }
    } finally {
      window.clearTimeout(timeout);
      if (cityRequest.current === controller && controller.signal.reason !== "unmounted") {
        cityRequest.current = null;
        setCityBusy(false);
      }
    }
  }

  function addWholeCity(event) {
    event.preventDefault();
    void findCity(wholeCity.trim(), (label) => {
      if (locations.some((location) => normalizeCity(location) === normalizeCity(label))) {
        setCityError("This city is already added.");
      } else if (locations.length >= limits.locations) {
        setCityError(`You can add up to ${limits.locations} locations.`);
      } else if (label.length > limits.location) {
        setCityError("This city name exceeds the location length limit.");
      } else {
        onAdd(label);
      }
    });
  }

  const addMessage = selected && (
    locations.some((location) => location.toLowerCase() === selected.key) ? "This area is already added." :
    locations.length >= limits.locations ? `You can add up to ${limits.locations} locations.` :
    selected.label.length > limits.location ? "This area's name is too long. Select a nearby area." : ""
  );
  const areaOptions = areas.length > 0 && (
    <ul className="cmp-location-picker__results" aria-label="Matching city areas">
      {areas.map((area) => (
        <li key={area.key}>
          <button type="button" aria-pressed={selected?.key === area.key} onClick={() => chooseArea(area)}>
            <MapPin size={17} aria-hidden="true" />
            <span><strong>{area.name}</strong>{area.city && <small>{area.city}</small>}</span>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <section className="cmp-location-picker" aria-labelledby="campaign-location-heading">
      <header className="cmp-location-picker__header">
        <Button type="button" variant="ghost" size="sm" icon={ArrowLeft} onClick={onBack}>
          {backLabel}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="accent"
          icon={Plus}
          disabled={!selected || busy || Boolean(addMessage)}
          onClick={() => onAdd(selected.label)}
        >
          Add location
        </Button>
      </header>
      <div className="pnl-card cmp-location-picker__body">
        <div className="cmp-location-picker__sidebar">
          <h1 id="campaign-location-heading" ref={heading} tabIndex={-1}>Select an area</h1>
          <form onSubmit={addWholeCity} className="cmp-location-picker__search cmp-location-picker__whole-city">
            <label htmlFor="campaign-whole-city">Add a whole city (optional)</label>
            <div className="cmp-location-picker__search-row">
              <div className="cmp-location-picker__search-field">
                <input id="campaign-whole-city" value={wholeCity} placeholder="e.g. Karachi"
                  maxLength={limits.location} disabled={cityBusy}
                  onChange={(event) => { setWholeCity(event.target.value); setCityError(""); }} />
              </div>
              <Button type="submit" size="sm" icon={Plus} disabled={cityBusy || wholeCity.trim().length < 2}>
                {cityBusy ? "Checking…" : "Add city"}
              </Button>
            </div>
            {cityError && <p className="field__error" role="alert">{cityError}</p>}
          </form>
          <form onSubmit={handleSearch} className="cmp-location-picker__search">
            <span id="campaign-city-label">Select city</span>
            <details
              className="cmp-location-picker__city"
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
              }}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || !event.currentTarget.open) return;
                event.currentTarget.open = false;
                event.currentTarget.firstElementChild.focus();
              }}
            >
              <summary aria-labelledby="campaign-city-label campaign-city-value">
                <span id="campaign-city-value">{cityFilter || "All Pakistan"}</span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div className="cmp-location-picker__city-options">
              <input className="cmp-location-picker__city-query" aria-label="Filter Pakistan cities"
                placeholder="Find a city" value={citySearch} onChange={(event) => setCitySearch(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
              <ul aria-label="Choose a city">
                {["", ...CITY_NAMES.filter((city) => normalizeCity(city).includes(normalizeCity(citySearch)))].map((city) => (
                  <li key={city}>
                    <button
                      type="button"
                      aria-pressed={city === cityFilter}
                      onClick={(event) => {
                        const menu = event.currentTarget.closest("details");
                        menu.open = false;
                        menu.firstElementChild.focus();
                        selectCity(city);
                      }}
                    >
                      {city || "All Pakistan"}
                    </button>
                  </li>
                ))}
                {citySearch.trim().length >= 2 && !CITY_NAMES.some((city) => normalizeCity(city) === normalizeCity(citySearch)) && (
                  <li><button type="button" disabled={cityBusy} onClick={(event) => {
                    const menu = event.currentTarget.closest("details");
                    void findCity(citySearch.trim(), (city, center) => {
                      menu.open = false;
                      menu.firstElementChild.focus();
                      selectCity(city, center);
                    });
                  }}>Find “{citySearch.trim()}” on the map</button></li>
                )}
              </ul>
              </div>
            </details>
            <label htmlFor="campaign-area-search">Search city areas</label>
            <div className="cmp-location-picker__search-row">
              <div className="cmp-location-picker__search-field">
                <input
                  id="campaign-area-search"
                  ref={searchInput}
                  type="text"
                  autoComplete="off"
                  value={query}
                  placeholder={cityFilter ? "e.g. Saddar" : "e.g. Saddar, Karachi"}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    updateSearch(event.target.value, cityFilter);
                  }}
                  required
                />
                {query && (
                  <button type="button" aria-label="Clear search" onClick={() => {
                    setQuery("");
                    updateSearch("", cityFilter);
                    searchInput.current.focus();
                  }}>
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </div>
              <Button type="submit" size="sm" icon={Search} disabled={busy || !query.trim()}>
                Search
              </Button>
            </div>
            {query.trim() && areaOptions}
          </form>
          <p className="cmp-location-picker__status" role="status">
            {busy ? "Finding areas…" : message || addMessage || (selected ? `Selected: ${selected.label}` :
              areas.length ? "Select a matching area." :
              "Search by area or street name, or zoom in and click the map.")}
          </p>
          {!query.trim() && areaOptions}
        </div>
        <div className="cmp-location-picker__map">
          <div ref={container} role="region" aria-label="Interactive map of Pakistan" />
          {tileError && <p role="status" className="cmp-location-picker__tile-error">Map tiles could not load. You can still use search.</p>}
        </div>
      </div>
    </section>
  );
}
