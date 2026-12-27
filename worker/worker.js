const TMDB = "https://api.themoviedb.org/3";
const OMDB = "https://www.omdbapi.com/";
const SERIESGRAPH = "https://api.seriesgraph.com/v1";

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGIN || "*").split(",").map((s) => s.trim());
  const ok = allowed.includes("*") || allowed.includes(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin || "*" : allowed[0],
    "Access-Control-Allow-Headers": "X-Token, Content-Type",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Vary": "Origin"
  };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers }
  });
}

async function tmdb(path, params, env, ttl) {
  const url = new URL(TMDB + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("api_key", env.TMDB_API_KEY);
  const res = await fetch(url.toString(), { cf: { cacheTtl: ttl, cacheEverything: true } });
  if (!res.ok) {
    const err = new Error("tmdb_" + res.status);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function slimItem(r) {
  return {
    id: r.id,
    type: r.media_type,
    title: r.title || r.name || "",
    year: (r.release_date || r.first_air_date || "").slice(0, 4),
    poster: r.poster_path || "",
    rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : 0
  };
}

function slimProviders(list) {
  return (list || []).map((p) => ({
    id: p.provider_id,
    name: p.provider_name,
    logo: p.logo_path || ""
  }));
}

async function handleSearch(url, env) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  if (q.length < 2) return { results: [] };
  const data = await tmdb("/search/multi", { query: q, language: "de-DE", include_adult: "false" }, env, 3600);
  const results = (data.results || [])
    .filter((r) => r.media_type === "movie" || r.media_type === "tv")
    .slice(0, 18)
    .map(slimItem);
  return { results };
}

async function handleTitle(url, env) {
  const type = url.searchParams.get("type");
  const id = parseInt(url.searchParams.get("id"), 10);
  if ((type !== "movie" && type !== "tv") || !Number.isInteger(id) || id <= 0) {
    const err = new Error("bad_request");
    err.status = 400;
    throw err;
  }
  const [details, prov] = await Promise.all([
    tmdb("/" + type + "/" + id, { language: "de-DE", append_to_response: "external_ids" }, env, 3600),
    tmdb("/" + type + "/" + id + "/watch/providers", {}, env, 1800)
  ]);
  const countries = {};
  for (const [code, entry] of Object.entries(prov.results || {})) {
    countries[code] = {
      link: entry.link || "",
      flatrate: slimProviders(entry.flatrate),
      free: slimProviders(entry.free),
      ads: slimProviders(entry.ads),
      rent: slimProviders(entry.rent),
      buy: slimProviders(entry.buy)
    };
  }
  return {
    id,
    type,
    title: details.title || details.name || "",
    original: details.original_title || details.original_name || "",
    year: (details.release_date || details.first_air_date || "").slice(0, 4),
    overview: details.overview || "",
    poster: details.poster_path || "",
    rating: details.vote_average ? Math.round(details.vote_average * 10) / 10 : 0,
    imdbId: (details.external_ids && details.external_ids.imdb_id) || details.imdb_id || "",
    countries,
    fetchedAt: new Date().toISOString()
  };
}

async function safeJson(url, init, ttl) {
  try {
    const res = await fetch(url, { ...init, cf: { cacheTtl: ttl, cacheEverything: true } });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

async function omdbRatings(imdbId, env) {
  if (!env.OMDB_API_KEY || !/^tt\d+$/.test(imdbId)) return null;
  const url = OMDB + "?i=" + imdbId + "&apikey=" + encodeURIComponent(env.OMDB_API_KEY);
  const d = await safeJson(url, {}, 43200);
  if (!d || d.Response === "False") return null;
  const out = {};
  (d.Ratings || []).forEach((r) => {
    if (r.Source === "Rotten Tomatoes") out.rt = r.Value;
    if (r.Source === "Metacritic") out.meta = r.Value;
    if (r.Source === "Internet Movie Database") out.imdb = r.Value;
  });
  if (d.imdbVotes && d.imdbVotes !== "N/A") out.imdbVotes = d.imdbVotes;
  return Object.keys(out).length ? out : null;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

async function seriesGraph(id, env) {
  if (!env.SERIESGRAPH_API_KEY) return null;
  const init = { headers: { "X-API-Key": env.SERIESGRAPH_API_KEY } };
  const [show, eps] = await Promise.all([
    safeJson(SERIESGRAPH + "/shows/" + id, init, 43200),
    safeJson(SERIESGRAPH + "/shows/" + id + "/episodes", init, 43200)
  ]);
  if (!show && !eps) return null;
  const att = (show && show.attribution) || (eps && eps.attribution) || {};
  const list = ((eps && eps.episodes) || [])
    .map((e) => ({ s: num(e.season), e: num(e.episode), r: num(e.rating), v: num(e.votes) }))
    .filter((e) => e.s !== null && e.e !== null);
  return {
    rating: show && show.community ? num(show.community.rating) : null,
    votes: show && show.community ? num(show.community.votes) : null,
    url: (show && show.show && show.show.url) || "",
    attribution: {
      text: att.text || "Series Graph",
      url: att.url || (show && show.show && show.show.url) || "https://seriesgraph.com",
      icon: att.icon || ""
    },
    episodes: list
  };
}

async function handleRatings(url, env) {
  const type = url.searchParams.get("type");
  const id = parseInt(url.searchParams.get("id"), 10);
  const imdb = url.searchParams.get("imdb") || "";
  if ((type !== "movie" && type !== "tv") || !Number.isInteger(id) || id <= 0) {
    const err = new Error("bad_request");
    err.status = 400;
    throw err;
  }
  const [omdb, sg] = await Promise.all([
    omdbRatings(imdb, env),
    type === "tv" ? seriesGraph(id, env) : Promise.resolve(null)
  ]);
  return { omdb, seriesGraph: sg };
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "GET") return json({ error: "method" }, 405, cors);
    const token = request.headers.get("X-Token") || "";
    if (!env.ACCESS_TOKEN || token !== env.ACCESS_TOKEN) return json({ error: "unauthorized" }, 401, cors);
    if (!env.TMDB_API_KEY) return json({ error: "no_key" }, 500, cors);
    const url = new URL(request.url);
    try {
      const action = url.searchParams.get("action");
      if (action === "search") return json(await handleSearch(url, env), 200, cors);
      if (action === "title") return json(await handleTitle(url, env), 200, cors);
      if (action === "ratings") return json(await handleRatings(url, env), 200, cors);
      if (action === "ping") return json({ ok: true }, 200, cors);
      return json({ error: "unknown_action" }, 400, cors);
    } catch (e) {
      const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 502;
      return json({ error: e.message || "upstream" }, status, cors);
    }
  }
};
