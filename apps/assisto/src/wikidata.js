const API = "https://www.wikidata.org/w/api.php";

async function request(params) {
  const url = new URL(API);

  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  url.searchParams.set("format", "json");
  url.searchParams.set("origin", "*");

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Wikidata request failed: ${response.status}`);
  }

  return response.json();
}


async function findEntity(search) {
  const data = await request({
    action: "wbgetentities",
    sites: "enwiki",
    titles: search.trim().replace(/_/g, " "),
    normalize: "",
    props: "labels|descriptions",
    languages: "en",
  });

  const entry = Object.entries(data.entities || {})
    .find(([id, item]) =>
      /^Q\d+$/.test(id) && !item.missing
    );

  if (!entry) {
    // The exact title was not found (for example because of capital letters),
    // so fall back to a search by name.
    const found = await request({
      action: "wbsearchentities",
      search: search.trim(),
      language: "en",
      type: "item",
      limit: 1,
    });

    const hit = found.search?.[0];

    if (!hit) {
      throw new Error(
        `Could not find anything about "${search}".`
      );
    }

    return {
      id: hit.id,
      label: hit.label || search,
      description: hit.description || "",
    };
  }

  const [entityId, entity] = entry;

  return {
    id: entity.id || entityId,
    label: entity.labels?.en?.value || search,
    description: entity.descriptions?.en?.value || "",
  };
}


const propertyCache = new Map();

// Turns a property name such as "date of birth" into a Wikidata ID such as "P569".
// Results are remembered, so each property name is only searched once.
export async function findPropertyId(name) {
  const cacheKey = name.trim().toLowerCase();
  if (propertyCache.has(cacheKey)) return propertyCache.get(cacheKey);

  const data = await request({
    action: "wbsearchentities",
    search: name,
    language: "en",
    type: "property",
    limit: 5,
  });

  // Prefer an exact name match ("capital" over "capital of").
  const wanted = name.trim().toLowerCase();
  const match =
    data.search?.find((item) => item.label?.toLowerCase() === wanted) ||
    data.search?.[0];

  if (!match) {
    throw new Error(`I couldn't find a Wikidata property for "${name}".`);
  }

  propertyCache.set(cacheKey, match.id);
  return match.id;
}


function formatTime(value) {
  const time = value.time.replace(/^[+-]/, "");
  const precision = value.precision;

  const year = time.slice(0, 4);
  const month = time.slice(5, 7);
  const day = time.slice(8, 10);

  if (precision >= 11) {
    return `${day} ${new Date(`${year}-${month}-01`)
      .toLocaleString("en", { month: "long" })} ${year}`;
  }

  if (precision === 10) {
    return new Date(`${year}-${month}-01`)
      .toLocaleString("en", {
        month: "long",
        year: "numeric",
      });
  }

  return year;
}

function formatQuantity(value) {
  const amount = Number(value.amount);

  const formatted = new Intl.NumberFormat("en", {
    maximumFractionDigits: 3,
  }).format(amount);

  const unitId = value.unit.split("/").pop();

  const units = {
    Q11573: "m",
    Q174728: "cm",
    Q828224: "km",
    Q11570: "kg",
    Q712226: "km²",
  };

  const unit = units[unitId] || "";

  return unit ? `${formatted} ${unit}` : formatted;
}

async function getItemLabel(id) {
  const data = await request({
    action: "wbgetentities",
    ids: id,
    props: "labels",
    languages: "en",
  });

  return data.entities?.[id]?.labels?.en?.value || id;
}

async function getMeanRadiusStatement(claims) {
  const statements = claims?.P2120 || [];

  for (const statement of statements) {
    const qualifiers = statement.qualifiers?.P518 || [];

    for (const qualifier of qualifiers) {
      const id = qualifier.datavalue?.value?.id;
      if (!id) continue;

      const label = await getItemLabel(id);
      const normalizedLabel = label.toLowerCase().trim();

      if (
        normalizedLabel === "mean radius" ||
        normalizedLabel === "mean"
      ) {
        return statement;
      }
    }
  }

  return null;
}

function radiusInKilometres(statement) {
  const value = statement?.mainsnak?.datavalue?.value;

  if (!value || value.amount === undefined) {
    throw new Error("Could not read the planet's mean radius.");
  }

  const amount = Number(value.amount);
  const unitId = value.unit.split("/").pop();

  const conversions = {
    Q828224: 1,       // kilometre
    Q11573: 0.001,    // metre
    Q174728: 0.00001, // centimetre
  };

  if (!(unitId in conversions)) {
    throw new Error("Unsupported radius measurement unit.");
  }

  return amount * conversions[unitId];
}


function extractValue(claim) {
  const value = claim?.mainsnak?.datavalue?.value;

  if (value === undefined || value === null) return null;

  if (typeof value === "object") {
    if (value.time) {
      return formatTime(value);
    }

    if (value.amount !== undefined) {
      return formatQuantity(value);
    }

    if (value.id) {
      return { itemId: value.id };
    }

    return null;
  }

  return String(value);
}


// Among several statements, picks the one with the most recent "point in time".
function latestStatement(list) {
  const timeOf = (s) => s?.qualifiers?.P585?.[0]?.datavalue?.value?.time || "";

  return list.reduce(
    (best, s) => (!best || timeOf(s) > timeOf(best) ? s : best),
    null
  );
}

export async function getWikidataAnswer(entityName, propertyId) {
  // propertyId may be an ID string or a promise that resolves to one,
  // so the entity search and the property search run at the same time.
  const [entity, resolvedPropertyId] = await Promise.all([
    findEntity(entityName),
    propertyId,
  ]);
  propertyId = resolvedPropertyId;

  const data = await request({
    action: "wbgetentities",
    ids: entity.id,
    props: "claims",
  });

  const claims = data.entities?.[entity.id]?.claims;
  console.log("Resolved entity:", entity.id, entity.label, "property:", propertyId);
  const statements = claims?.[propertyId] || [];

  let answer = null;

  // Ignore deprecated statements and ones that have ended (qualifier P582 = end time).
  const current = statements.filter(
    (s) => s.rank !== "deprecated" && !s.qualifiers?.P582
  );
  const pool = current.length ? current : statements;

  const bestStatement =
    pool.find(item => item.rank === "preferred") ||
    latestStatement(pool.filter(item => item.rank === "normal"));

  if (bestStatement) {
    const value = extractValue(bestStatement);

    if (value !== null) {
      answer = value;

      if (typeof value === "object" && value.itemId) {
        answer = await getItemLabel(value.itemId);
      }
    }
  }

  // If circumference is unavailable, calculate it from mean radius.
  let derived = false;

  if (answer === null && propertyId === "P2547") {
    const radiusStatement = await getMeanRadiusStatement(claims);

    if (!radiusStatement) {
      throw new Error(
        `No circumference or mean radius found for ${entity.label}.`
      );
    }

    const radius = radiusInKilometres(radiusStatement);
    const circumference = 2 * Math.PI * radius;

    answer = `${new Intl.NumberFormat("en", {
      maximumFractionDigits: 1,
    }).format(circumference)} km`;

    derived = true;
  }

  if (answer === null) {
    throw new Error(
      `No ${propertyId} information found for ${entity.label}.`
    );
  }

  return {
    answer,
    entity: entity.label,
    description: entity.description || "",
    source: `https://www.wikidata.org/wiki/${entity.id}`,
    derived,
  };
}