const api = require("./riyadhApi");

// ─── Known reservations (static; rarely changes) ───────────────────────────
const RESERVATIONS = [
  {
    slug: "al-hayer-wetland-reserve",
    name: "Al-Hayer Wetland Reserve",
    keywords: ["hayer", "wetland", "hayr"],
  },
  {
    slug: "king-khalid-reserve",
    name: "King Khalid Reserve",
    keywords: ["khalid", "thumama"],
  },
  {
    slug: "imam-abdulaziz-bin-mohammed-reserve",
    name: "Imam Abdulaziz bin Mohammed Reserve",
    keywords: ["abdulaziz", "mohammed", "khuraim", "rawdat"],
  },
  {
    slug: "king-abdulaziz-reserve",
    name: "King Abdulaziz Reserve",
    keywords: ["abdulaziz reserve", "tanhat"],
  },
];

// ─── Page redirect targets ─────────────────────────────────────────────────
const PAGE_ROUTES = {
  home: { path: "", label: "Homepage" },
  plants: { path: "/plants", label: "All Plants" },
  reservations: {
    path: "/reservation-projects",
    label: "Reservations & Projects",
  },
  contact: { path: "/contact", label: "Contact Us" },
};

// ─── Keyword-based intent detection ────────────────────────────────────────
// Returns { intent, params } where params carry extracted entities
function detectIntent(message) {
  const msg = message.toLowerCase().trim();

  // Contact
  if (/\b(contact|reach|email|phone|call us|get in touch)\b/.test(msg)) {
    return { intent: "redirect", params: { page: "contact" } };
  }

  // Reservation / nature reserve
  if (/\b(reserv|reserve|nature|park|project)\b/.test(msg)) {
    const matched = RESERVATIONS.find((r) =>
      r.keywords.some((k) => msg.includes(k))
    );
    if (matched) {
      return {
        intent: "redirect",
        params: {
          page: "reservation_detail",
          slug: matched.slug,
          name: matched.name,
        },
      };
    }
    return { intent: "redirect", params: { page: "reservations" } };
  }

  // Specific plant by name/slug — look for "tell me about X", "show me X", "plant X"
  const plantMatch = msg.match(
    /(?:tell me about|show me|find|look up|details? (?:of|on|about)|what is|info on)\s+(.+)/
  );
  if (plantMatch) {
    return {
      intent: "plant_lookup",
      params: { query: plantMatch[1].trim() },
    };
  }

  // Browse / list plants
  if (/\b(plants|all plants|browse|list|catalog|categories)\b/.test(msg)) {
    return { intent: "redirect", params: { page: "plants" } };
  }

  // Search
  if (/\b(search|find|look for|looking for)\b/.test(msg)) {
    const searchMatch = msg.match(
      /(?:search|find|look for|looking for)\s+(.+)/
    );
    if (searchMatch) {
      return {
        intent: "search",
        params: { query: searchMatch[1].trim() },
      };
    }
    return { intent: "clarify", params: { missing: "search_query" } };
  }

  // About / homepage
  if (/\b(about|riyadh plant|what is this|homepage|home page|main page)\b/.test(msg)) {
    return { intent: "about", params: {} };
  }

  // Greeting
  if (
    /^(hi|hello|hey|good morning|good afternoon|good evening|salaam|marhaba|assalam)/i.test(
      msg
    )
  ) {
    return { intent: "greeting", params: {} };
  }

  // Fallback — let LLM handle with site context
  return { intent: "general", params: { rawMessage: message } };
}

// ─── Build context for the LLM based on intent ────────────────────────────
async function buildContext(intent, params) {
  switch (intent) {
    case "about": {
      const home = await api.getHome();
      if (home?.about) {
        return {
          context: `About Riyadh Plants: ${home.about.content}`,
          suggestedAction: "answer",
        };
      }
      return { context: "", suggestedAction: "answer" };
    }

    case "plant_lookup": {
      // Try slug first (hyphenated lowercase)
      const slug = params.query.toLowerCase().replace(/\s+/g, "-");
      let plant = await api.getPlantBySlug(slug);
      if (plant) {
        return {
          context: formatPlantContext(plant),
          suggestedAction: "answer",
          redirectUrl: api.siteUrl(`/plants/${plant.slug}`),
          redirectLabel: plant.name,
        };
      }
      // Fallback to search
      const results = await api.searchPlants(params.query);
      if (results && Array.isArray(results) && results.length > 0) {
        return {
          context: `Search results for "${params.query}": ${results
            .slice(0, 5)
            .map((p) => `${p.name} (${p.name_latin})`)
            .join(", ")}`,
          suggestedAction: "answer",
          searchResults: results.slice(0, 5),
        };
      }
      // Check if results is paginated object
      if (results?.data && Array.isArray(results.data)) {
        return {
          context: `Search results for "${params.query}": ${results.data
            .slice(0, 5)
            .map((p) => `${p.name || p.name_en}`)
            .join(", ")}`,
          suggestedAction: "answer",
          searchResults: results.data.slice(0, 5),
        };
      }
      return {
        context: `No plants found matching "${params.query}".`,
        suggestedAction: "answer",
      };
    }

    case "search": {
      const results = await api.searchPlants(params.query);
      const items =
        results && Array.isArray(results)
          ? results
          : results?.data && Array.isArray(results.data)
            ? results.data
            : [];
      if (items.length > 0) {
        return {
          context: `Search results for "${params.query}": ${items
            .slice(0, 5)
            .map((p) => `${p.name || p.name_en} (${p.name_latin || ""})`)
            .join(", ")}`,
          suggestedAction: "answer",
          searchResults: items.slice(0, 5),
        };
      }
      return {
        context: `No results found for "${params.query}".`,
        suggestedAction: "answer",
      };
    }

    case "redirect": {
      const page = params.page;
      if (page === "reservation_detail") {
        return {
          context: `User wants to visit ${params.name} page.`,
          suggestedAction: "redirect",
          redirectUrl: api.siteUrl(
            `/reservation-projects#${params.slug}`
          ),
          redirectLabel: params.name,
        };
      }
      const route = PAGE_ROUTES[page];
      if (route) {
        return {
          context: `User wants to visit the ${route.label} page.`,
          suggestedAction: "redirect",
          redirectUrl: api.siteUrl(route.path),
          redirectLabel: route.label,
        };
      }
      return { context: "", suggestedAction: "answer" };
    }

    case "clarify":
      return {
        context: `Need more information: ${params.missing}`,
        suggestedAction: "clarify",
      };

    case "greeting":
      return {
        context:
          "User is greeting the assistant. Respond warmly as the Riyadh Plants website assistant.",
        suggestedAction: "answer",
      };

    case "general":
    default:
      return {
        context:
          "Answer based on your knowledge of the Riyadh Plants website. If unsure, suggest browsing the site or using the search.",
        suggestedAction: "answer",
      };
  }
}

function formatPlantContext(plant) {
  let ctx = `Plant: ${plant.name} (Latin: ${plant.name_latin})\n`;
  if (plant.content) {
    // Truncate long content for prompt efficiency
    ctx += `Description: ${plant.content.substring(0, 400)}\n`;
  }
  if (plant.sections_details) {
    for (const section of plant.sections_details) {
      if (section.children) {
        for (const child of section.children) {
          if (child.value) {
            ctx += `${child.title}: ${child.value}\n`;
          }
        }
      }
    }
  }
  return ctx;
}

module.exports = { detectIntent, buildContext, PAGE_ROUTES, RESERVATIONS };
