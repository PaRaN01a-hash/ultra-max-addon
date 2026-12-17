const { fetchTrakt } = require("./api-helpers");
const { traktToMetas } = require("./metadata-service");
const axios = require('axios');
const { mutateAccount, MUTATION_REASONS = { OAUTH_INTEGRATION: "oauth-integration" } } = require("../utils/config-store");

const crypto = require("crypto");
const _traktRefreshBlacklist = new Map();
const refreshInflight = new Map();
const BLACKLIST_TTL = 24 * 60 * 60 * 1000;
const LIMIT = 2048;

function refreshTraktToken(userToken, config) {
  if (!config.traktRefreshToken) return Promise.resolve(null);
  const identity = crypto.createHash("sha256").update(JSON.stringify([userToken, config.traktRefreshToken])).digest("hex");
  const until = _traktRefreshBlacklist.get(identity);
  if (until > Date.now()) return Promise.resolve(null);
  _traktRefreshBlacklist.delete(identity);
  if (refreshInflight.has(identity)) return refreshInflight.get(identity);
  const task = performRefresh(userToken, config, identity).finally(() => refreshInflight.delete(identity));
  refreshInflight.set(identity, task);
  return task;
}

async function performRefresh(userToken, config, identity) {
  try {
    const res = await axios.post('https://auth.trakt.tv/oauth/token', {
      refresh_token: config.traktRefreshToken,
      client_id: process.env.TRAKT_CLIENT_ID,
      client_secret: process.env.TRAKT_CLIENT_SECRET,
      grant_type: 'refresh_token'
    }, { timeout: 10000, headers: { 'Content-Type': 'application/json' } });
    const data = res.data;
    if(!data.access_token) return null;
    await mutateAccount(userToken, account => {
      if (account.traktRefreshToken !== config.traktRefreshToken) return;
      account.traktAccessToken = data.access_token;
      account.traktRefreshToken = data.refresh_token;
      account.traktTokenExpiry = Date.now() + (data.expires_in * 1000);
    }, { reason: MUTATION_REASONS.OAUTH_INTEGRATION });
    console.log('[Trakt] Token refresh persisted');
    return data.access_token;
  } catch(e) {
    if (e && e.code === "PROFILE_STORE_MIRROR_FAILED") throw e;
    const status = e.response && e.response.status;
    if(status === 400 || status === 401) {
      // Permanent failure — blacklist this token for 24h to stop retry spam
      if (_traktRefreshBlacklist.size >= LIMIT) _traktRefreshBlacklist.delete(_traktRefreshBlacklist.keys().next().value);
      _traktRefreshBlacklist.set(identity, Date.now() + BLACKLIST_TTL);
      console.error('[Trakt] Refresh permanently failed — blacklisted 24h');
    } else {
      console.error('[Trakt] Refresh failed');
    }
    return null;
  }
}

async function getValidTraktToken(userToken, config) {
  if(!config.traktAccessToken) return null;
  if(config.traktTokenExpiry && Date.now() > config.traktTokenExpiry - 300000) {
    const newToken = await refreshTraktToken(userToken, config);
    return newToken || null;
  }
  return config.traktAccessToken;
}

function buildTraktRecommendationsPath(type) {
  return type === "series" ? "/recommendations/shows" : "/recommendations/movies";
}

const _traktPublicListIdCache = new Map();
const TRAKT_PUBLIC_LIST_CACHE_TTL = 6 * 60 * 60 * 1000;

function parseTraktPublicListRef(value) {
  const text = String(value || "").trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) return { kind: "id", id: String(Number(text)) };

  let user = null;
  let slug = null;
  try {
    const url = new URL(text);
    if (!/^(?:www\.)?trakt\.tv$/i.test(url.hostname)) return null;
    const match = url.pathname.match(/^\/users\/([^/]+)\/lists\/([^/?#]+)/i);
    if (!match) return null;
    user = decodeURIComponent(match[1]);
    slug = decodeURIComponent(match[2]);
  } catch (_) {
    const match = text.match(/^([^/\s]+)\/([^/\s]+)$/);
    if (!match) return null;
    user = match[1];
    slug = match[2];
  }

  if (!user || !slug) return null;
  return { kind: "slug", user, slug, key: `${user}/${slug}`.toLowerCase() };
}

async function resolveTraktPublicListId(value, traktClientId) {
  const ref = parseTraktPublicListRef(value);
  if (!ref) return null;
  if (ref.kind === "id") return ref.id;

  const cached = _traktPublicListIdCache.get(ref.key);
  if (cached && Date.now() - cached.at < TRAKT_PUBLIC_LIST_CACHE_TTL) return cached.id;

  const data = await fetchTrakt(
    `/users/${encodeURIComponent(ref.user)}/lists/${encodeURIComponent(ref.slug)}?extended=full`,
    traktClientId
  );
  const id = Number(data?.ids?.trakt || data?.id);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const resolved = String(id);
  _traktPublicListIdCache.set(ref.key, { id: resolved, at: Date.now() });
  return resolved;
}

function buildTraktPublicListPath(listId, type, skip = 0) {
  const id = Number(listId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const media = type === "series" ? "shows" : "movies";
  const offset = Math.max(0, Number(skip) || 0);
  const page = Math.floor(offset / 100) + 1;
  return `/lists/${id}/items/${media}?limit=100&page=${page}&extended=full`;
}

async function handleTraktCatalog(
  handler,
  type,
  traktUser,
  language,
  rpdbKey,
  tpKey,
  excludeUnreleased,
  traktClientId,
  traktAccessToken = null,
  userToken = null,
  userConfig = null,
  bpStyle = null,
  runtimeDeps = {}
) {
  const resultsMapper = typeof runtimeDeps.traktToMetas === "function"
    ? runtimeDeps.traktToMetas
    : traktToMetas;
  // Refresh token if needed
  let activeToken = traktAccessToken;
  if(traktAccessToken && userToken && userConfig) {
    activeToken = await getValidTraktToken(userToken, userConfig);
  }
  const authHeaders = activeToken
    ? { 'Authorization': `Bearer ${activeToken}`, 'trakt-api-version': '2', 'trakt-api-key': traktClientId }
    : null;
  switch (handler) {
    case "trakt_recommendations": {
      if (!activeToken) return { metas: [] };
      const path = buildTraktRecommendationsPath(type);
      const data = await fetchTrakt(`${path}?limit=50`, traktClientId, authHeaders);
      return {
        metas: await resultsMapper(
          data, type, language, rpdbKey, tpKey, excludeUnreleased, bpStyle, userConfig
        )
      };
    }

    case "trakt_public_list": {
      const listRef =
        runtimeDeps?.publicList?.listId ||
        runtimeDeps?.publicList?.listUrl ||
        runtimeDeps?.publicList?.value;
      let listId = null;
      try {
        listId = await resolveTraktPublicListId(listRef, traktClientId);
      } catch (error) {
        console.warn(`[Trakt] Public list lookup failed: ${error.message}`);
        return { metas: [] };
      }
      const path = buildTraktPublicListPath(listId, type, runtimeDeps?.skip);
      if (!path) return { metas: [] };
      const data = await fetchTrakt(path, traktClientId);
      return {
        metas: await resultsMapper(
          data, type, language, rpdbKey, tpKey, excludeUnreleased, bpStyle, userConfig
        )
      };
    }

    case "trakt_trending": {
      const path = type === "series" ? "/shows/trending" : "/movies/trending";
      const data = await fetchTrakt(`${path}?limit=50`, traktClientId, authHeaders);
      return {
        metas: await resultsMapper(
          data, type, language, rpdbKey, tpKey, excludeUnreleased, bpStyle, userConfig
        )
      };
    }

    case "trakt_popular": {
      const path = type === "series" ? "/shows/popular" : "/movies/popular";
      const data = await fetchTrakt(`${path}?limit=50&extended=full`, traktClientId, authHeaders);
      return {
        metas: await resultsMapper(
          data, type, language, rpdbKey, tpKey, excludeUnreleased, bpStyle, userConfig
        )
      };
    }

    case "trakt_anticipated": {
      const path = type === "series" ? "/shows/anticipated" : "/movies/anticipated";
      const data = await fetchTrakt(`${path}?limit=50`, traktClientId, authHeaders);
      return {
        metas: await resultsMapper(
          data, type, language, rpdbKey, tpKey, excludeUnreleased, bpStyle, userConfig
        )
      };
    }

    case "trakt_user_favorites": {
      if (!traktUser) return { metas: [] };
      const t = type === "series" ? "shows" : "movies";
      const data = await fetchTrakt(`/users/${traktUser}/favorites/${t}?limit=50`, traktClientId, authHeaders);
      return {
        metas: await resultsMapper(
          data, type, language, rpdbKey, tpKey, excludeUnreleased, bpStyle, userConfig
        )
      };
    }

    case "trakt_user_watchlist": {
      if (!traktUser) return { metas: [] };
      const t = type === "series" ? "shows" : "movies";
      const data = await fetchTrakt(`/users/${traktUser}/watchlist/${t}?limit=50`, traktClientId, authHeaders);
      return {
        metas: await resultsMapper(
          data, type, language, rpdbKey, tpKey, excludeUnreleased, bpStyle, userConfig
        )
      };
    }

    case "trakt_user_collection": {
      if (!traktUser) return { metas: [] };
      const t = type === "series" ? "shows" : "movies";
      const data = await fetchTrakt(`/users/${traktUser}/collection/${t}`, traktClientId, authHeaders);
      return {
        metas: await resultsMapper(
          data, type, language, rpdbKey, tpKey, excludeUnreleased, bpStyle, userConfig
        )
      };
    }

    default:
      return null;
  }
}

module.exports = {
  handleTraktCatalog,
  getValidTraktToken,
  buildTraktRecommendationsPath,
  buildTraktPublicListPath,
  parseTraktPublicListRef,
  resolveTraktPublicListId
};
