// ============================================================
// HOSPEDAH — Edge Function: Feed do Instagram (Meta Graph API)
//
// Variáveis de ambiente necessárias (Supabase Dashboard → Settings → Edge Functions):
//   INSTAGRAM_ACCESS_TOKEN  → Long-lived User Access Token do Instagram Graph API
//   INSTAGRAM_USER_ID       → ID do usuário Instagram (Business/Creator)
//
// Como obter o token:
//   1. Crie um App no Meta for Developers (developers.facebook.com)
//   2. Adicione o produto "Instagram Graph API"
//   3. Conecte sua conta Instagram Business/Creator
//   4. Gere um User Token com escopos: instagram_basic, instagram_content_publish
//   5. Converta para Long-Lived Token (válido 60 dias) via:
//      GET https://graph.facebook.com/oauth/access_token?grant_type=fb_exchange_token
//          &client_id={app_id}&client_secret={app_secret}&fb_exchange_token={token}
//   6. Configure INSTAGRAM_ACCESS_TOKEN no Supabase Dashboard
//
// Renovação automática do token:
//   - Tokens válidos são renovados automaticamente 7 dias antes do vencimento.
//   - O novo token é salvo na tabela `instagram_config` (chave: instagram_access_token).
//   - Na próxima requisição, o token da tabela tem prioridade sobre a variável de ambiente.
//   - Crie a tabela com o SQL em supabase/migrations/001_instagram.sql.
//
// Cache automático no banco Supabase (tabela instagram_cache):
//   - Posts são buscados da API somente quando o cache expira (padrão: 60 min)
//   - Em caso de erro na API, retorna o cache desatualizado (graceful degradation)
//
// Parâmetros de query (GET):
//   limit         → número de posts a retornar (padrão: 12, max: 24)
//   stories_limit → número de stories a retornar (padrão: 10, max: 24)
//   force         → "1" para ignorar o cache e buscar direto da API
// ============================================================

import { serve }                from 'https://deno.land/std@0.224.0/http/server.ts';
import { createClient }         from 'https://esm.sh/@supabase/supabase-js@2';
import { getSupabaseSecretKey } from '../_shared/secret-key.ts';

const CACHE_TTL_MINUTES   = 60;
const DEFAULT_LIMIT       = 12;
const MAX_LIMIT           = 24;
const DEFAULT_STORIES_LIMIT = 10;
const MAX_STORIES_LIMIT     = 24;
// Renova o token quando restar menos de 7 dias para expirar
const TOKEN_REFRESH_DAYS  = 7;

const CORS_HEADERS: Record<string, string> = {
    'Access-Control-Allow-Origin':  'https://hospedah.tur.br',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin',
};

function json(data: unknown, status = 200): Response {
    return new Response(JSON.stringify(data), {
        status,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
}

// ── Renovação do token de longa duração ─────────────────────
// Retorna o novo token ou null em caso de falha.
async function refreshToken(token: string): Promise<string | null> {
    try {
        const url = `https://graph.instagram.com/refresh_access_token`
            + `?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`;
        const res  = await fetch(url);
        const data = await res.json() as { access_token?: string };
        return data.access_token ?? null;
    } catch {
        return null;
    }
}

type StoryItem = {
    id: string;
    media_type: string;
    media_url?: string;
    thumbnail_url?: string;
    permalink?: string;
    timestamp: string;
};

async function fetchStoriesFromUrl(url: string, profileUrl: string): Promise<StoryItem[]> {
    try {
        const res = await fetch(url);
        const data = await res.json() as { data?: StoryItem[] };
        if (!data.data || !Array.isArray(data.data)) return [];
        return data.data
            .filter((s) => Boolean(s.media_url || s.thumbnail_url))
            .map((s) => ({
                id: s.id,
                media_type: s.media_type,
                media_url: s.media_url,
                thumbnail_url: s.thumbnail_url,
                permalink: s.permalink || profileUrl,
                timestamp: s.timestamp,
            }));
    } catch {
        return [];
    }
}

async function fetchStories(accessToken: string, userId: string, limit: number): Promise<StoryItem[]> {
    const profileUrl = Deno.env.get('INSTAGRAM_PROFILE_URL') ?? 'https://www.instagram.com/flaviorjoao';
    const fields = 'id,media_type,media_url,thumbnail_url,permalink,timestamp';
    const encodedFields = encodeURIComponent(fields);

    // 1) Instagram Graph endpoint
    const igGraphUrl = `https://graph.instagram.com/${userId}/stories?fields=${encodedFields}&limit=${limit}&access_token=${encodeURIComponent(accessToken)}`;
    const viaInstagramGraph = await fetchStoriesFromUrl(igGraphUrl, profileUrl);
    if (viaInstagramGraph.length > 0) return viaInstagramGraph;

    // 2) Facebook Graph endpoint (alguns tokens/contas respondem por aqui)
    const fbGraphUrl = `https://graph.facebook.com/v23.0/${userId}/stories?fields=${encodedFields}&limit=${limit}&access_token=${encodeURIComponent(accessToken)}`;
    return await fetchStoriesFromUrl(fbGraphUrl, profileUrl);
}

serve(async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // Inicializa cliente Supabase (chave secreta para acessar a tabela de cache;
    // usa SUPABASE_SECRET_KEYS com fallback para a legada SUPABASE_SERVICE_ROLE_KEY)
    const supabase = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        getSupabaseSecretKey(),
    );

    // ── Resolve token: tabela instagram_config tem prioridade ────
    let ACCESS_TOKEN = Deno.env.get('INSTAGRAM_ACCESS_TOKEN') ?? '';
    const USER_ID    = Deno.env.get('INSTAGRAM_USER_ID')      ?? 'me';

    const { data: cfgRows } = await supabase
        .from('instagram_config')
        .select('value, expires_at')
        .eq('key', 'instagram_access_token')
        .maybeSingle();

    if (cfgRows?.value) {
        ACCESS_TOKEN = cfgRows.value as string;
    }

    if (!ACCESS_TOKEN) {
        return json({ error: 'INSTAGRAM_ACCESS_TOKEN não configurado.' }, 503);
    }

    // ── Renovação automática do token ────────────────────────────
    const expiresAt: Date | null = cfgRows?.expires_at
        ? new Date(cfgRows.expires_at as string)
        : null;
    const refreshThreshold = new Date(Date.now() + TOKEN_REFRESH_DAYS * 24 * 60 * 60 * 1000);

    if (!expiresAt || expiresAt <= refreshThreshold) {
        const newToken = await refreshToken(ACCESS_TOKEN);
        if (newToken) {
            const newExpiry = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString();
            await supabase
                .from('instagram_config')
                .upsert(
                    { key: 'instagram_access_token', value: newToken, expires_at: newExpiry },
                    { onConflict: 'key' },
                );
            ACCESS_TOKEN = newToken;
        }
    }

    const url         = new URL(req.url);
    const limit       = Math.min(parseInt(url.searchParams.get('limit') ?? String(DEFAULT_LIMIT), 10) || DEFAULT_LIMIT, MAX_LIMIT);
    const storiesLimit = Math.min(parseInt(url.searchParams.get('stories_limit') ?? String(DEFAULT_STORIES_LIMIT), 10) || DEFAULT_STORIES_LIMIT, MAX_STORIES_LIMIT);
    const force       = url.searchParams.get('force') === '1';
    const storiesPromise = fetchStories(ACCESS_TOKEN, USER_ID, storiesLimit);

    // ── Lê cache do banco ────────────────────────────────────────
    if (!force) {
        const cutoff = new Date(Date.now() - CACHE_TTL_MINUTES * 60 * 1000).toISOString();
        const { data: cached } = await supabase
            .from('instagram_cache')
            .select('id, media_type, media_url, thumbnail_url, permalink, caption, timestamp')
            .gte('cached_at', cutoff)
            .order('timestamp', { ascending: false })
            .limit(limit);

        if (cached && cached.length > 0) {
            return json({ source: 'cache', posts: cached, stories: await storiesPromise });
        }
    }

    // ── Busca da API do Instagram ────────────────────────────────
    // Inclui children para suportar CAROUSEL_ALBUM (álbuns com múltiplas fotos)
    const fields = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_url,thumbnail_url,media_type}';
    const apiUrl = `https://graph.instagram.com/${USER_ID}/media?fields=${encodeURIComponent(fields)}&limit=${limit}&access_token=${ACCESS_TOKEN}`;

    type ChildItem = {
        id: string;
        media_type: string;
        media_url?: string;
        thumbnail_url?: string;
    };

    type MediaItem = {
        id: string;
        media_type: string;
        media_url?: string;
        thumbnail_url?: string;
        permalink: string;
        caption?: string;
        timestamp: string;
        children?: { data: ChildItem[] };
    };

    let apiData: { data?: MediaItem[] };
    try {
        const res = await fetch(apiUrl);
        apiData   = await res.json() as { data?: MediaItem[] };
    } catch (_err) {
        // Falha de rede — retorna cache desatualizado se existir
        const { data: stale } = await supabase
            .from('instagram_cache')
            .select('id, media_type, media_url, thumbnail_url, permalink, caption, timestamp')
            .order('timestamp', { ascending: false })
            .limit(limit);

        if (stale && stale.length > 0) {
            return json({ source: 'stale_cache', posts: stale, stories: await storiesPromise });
        }
        return json({ error: 'Falha ao buscar o feed do Instagram.' }, 502);
    }

    if (!apiData.data || !Array.isArray(apiData.data)) {
        return json({ error: 'Resposta inválida da API do Instagram.', raw: apiData }, 502);
    }

    // Normaliza posts: IMAGE e VIDEO são usados diretamente;
    // CAROUSEL_ALBUM usa a mídia do primeiro filho como capa.
    const posts: Omit<MediaItem, 'children'>[] = apiData.data
        .map((p) => {
            if (p.media_type === 'CAROUSEL_ALBUM') {
                const firstChild = p.children?.data?.[0];
                return {
                    id:            p.id,
                    media_type:    'IMAGE' as const,
                    media_url:     firstChild?.media_url     ?? undefined,
                    thumbnail_url: firstChild?.thumbnail_url ?? undefined,
                    permalink:     p.permalink,
                    caption:       p.caption,
                    timestamp:     p.timestamp,
                };
            }
            const { children: _c, ...rest } = p;
            return rest;
        })
        .filter((p) => p.media_url);

    // ── Atualiza cache no banco ──────────────────────────────────
    if (posts.length > 0) {
        const now = new Date().toISOString();
        const rows = posts.map((p) => ({
            id:            p.id,
            media_type:    p.media_type,
            media_url:     p.media_url     ?? null,
            thumbnail_url: p.thumbnail_url ?? null,
            permalink:     p.permalink,
            caption:       p.caption       ?? null,
            timestamp:     p.timestamp,
            cached_at:     now,
        }));

        await supabase
            .from('instagram_cache')
            .upsert(rows, { onConflict: 'id' });
    }

    return json({ source: 'api', posts, stories: await storiesPromise });
});
