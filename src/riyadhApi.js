const axios = require("axios");

const BASE_URL =
  process.env.RIYADH_API_URL || "https://plant-riyad.azm-dev.com/api/v1";
const SITE_URL =
  process.env.RIYADH_SITE_URL || "https://rp-revamp.azm-dev.com/en";
const TIMEOUT = 8000;
const headers = { "X-localization": "en", Accept: "application/json" };

async function safeGet(url, params = {}) {
  try {
    const res = await axios.get(url, { params, headers, timeout: TIMEOUT });
    return res.data?.data ?? res.data;
  } catch (err) {
    console.error(`Riyadh API error [${url}]:`, err.message);
    return null;
  }
}

// GET /home — returns about, slider, plants (featured), reservations
async function getHome() {
  return safeGet(`${BASE_URL}/home`);
}

// GET /plants?category_id=&page=&per_page=
async function getPlants({ categoryId, page = 1, perPage = 15 } = {}) {
  const params = { page, per_page: perPage };
  if (categoryId) params.category_id = categoryId;
  return safeGet(`${BASE_URL}/plants`, params);
}

// GET /plant/:slug
async function getPlantBySlug(slug) {
  if (!slug) return null;
  return safeGet(`${BASE_URL}/plant/${encodeURIComponent(slug)}`);
}

// GET /search?search=&page=&per_page=
async function searchPlants(query, { page = 1, perPage = 10 } = {}) {
  if (!query) return null;
  return safeGet(`${BASE_URL}/search`, {
    search: query,
    page,
    per_page: perPage,
  });
}

// Build canonical site URLs
function siteUrl(path = "") {
  return `${SITE_URL}${path}`;
}

module.exports = {
  getHome,
  getPlants,
  getPlantBySlug,
  searchPlants,
  siteUrl,
  SITE_URL,
};
