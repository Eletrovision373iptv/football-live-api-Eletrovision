
import axios from 'axios';

const BASE_URL = 'https://api.dadosfutebol.com.br/v1';

const LIVE_CACHE_MS = 20 * 60 * 1000;
const SCHEDULE_CACHE_MS = 12 * 60 * 60 * 1000;

let liveCache: {
  expiresAt: number;
  data: any;
} | null = null;

let scheduleCache: {
  expiresAt: number;
  key: string;
  data: any[];
} | null = null;

let liveRequest: Promise<any> | null = null;
let scheduleRequest: Promise<any[]> | null = null;

function getApiKey(): string {
  const apiKey = process.env.DADOSFUTEBOL_API_KEY;

  if (!apiKey) {
    throw new Error(
      'DADOSFUTEBOL_API_KEY não configurada na Vercel'
    );
  }

  return apiKey;
}

async function apiGet(path: string, params?: any) {
  const response = await axios.get(`${BASE_URL}${path}`, {
    headers: {
      Authorization: `Bearer ${getApiKey()}`,
      Accept: 'application/json',
    },
    params,
    timeout: 20000,
  });

  return response.data;
}

function getLocalDate(isoDate: string, timezone: string): string {
  const date = new Date(isoDate);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const get = (type: string) =>
    parts.find(part => part.type === type)?.value || '';

  return `${get('year')}-${get('month')}-${get('day')}`;
}

function getMatchDate(match: any): string {
  return (
    match?.data_hora_realizacao ||
    match?.data_hora ||
    match?.data ||
    ''
  );
}

function getChampionshipName(championship: any): string {
  return (
    championship?.nome ||
    championship?.nome_popular ||
    'Outros campeonatos'
  );
}

function normalizeText(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function isFreeCompetition(championship: any): boolean {
  const text = normalizeText(
    `${championship?.nome || ''} ${championship?.slug || ''}`
  );

  const brazilianLeague =
    /brasileir/.test(text) && /serie.?[abcd]/.test(text);

  const brazilianCup =
    /copa.*brasil/.test(text);

  return brazilianLeague || brazilianCup;
}

/**
 * Consulta partidas ao vivo.
 * Mantém o formato usado pelo endpoint /matches/live.
 */
export async function getLiveMatches() {
  if (liveCache && Date.now() < liveCache.expiresAt) {
    return liveCache.data;
  }

  if (liveRequest) {
    return liveRequest;
  }

  liveRequest = (async () => {
    const response = await apiGet('/partidas/ao-vivo');
    const partidas = response?.data || [];
    const grupos = new Map<string, any>();

    for (const partida of partidas) {
      const campeonato = partida.campeonato || {};
      const id = String(
        campeonato.id || campeonato.nome || 'outros'
      );

      if (!grupos.has(id)) {
        grupos.set(id, {
          id: campeonato.id || null,
          name: getChampionshipName(campeonato),
          logo: campeonato.logo_url || '',
          matches: [],
        });
      }

      grupos.get(id).matches.push({
        ...partida,
        isLive: true,
        home: partida.time_mandante,
        away: partida.time_visitante,
        homeScore: partida.placar_mandante,
        awayScore: partida.placar_visitante,
      });
    }

    const data = {
      leagues: Array.from(grupos.values()),
      total: partidas.length,
      date: new Date().toISOString().split('T')[0],
      source: 'dadosfutebol',
      message: response?.meta?.mensagem || null,
    };

    liveCache = {
      data,
      expiresAt: Date.now() + LIVE_CACHE_MS,
    };

    return data;
  })();

  try {
    return await liveRequest;
  } finally {
    liveRequest = null;
  }
}

/**
 * Busca as rodadas das competições liberadas no plano gratuito.
 * A programação é guardada em cache por 12 horas.
 */
async function getFreeBrazilianFixtures(): Promise<any[]> {
  if (
    scheduleCache &&
    Date.now() < scheduleCache.expiresAt
  ) {
    return scheduleCache.data;
  }

  if (scheduleRequest) {
    return scheduleRequest;
  }

  scheduleRequest = (async () => {
    const championshipsResponse = await apiGet('/campeonatos', {
      temporada: String(new Date().getFullYear()),
    });

    const championships = (championshipsResponse?.data || [])
      .filter(isFreeCompetition);

    const results = await Promise.all(
      championships.map(async (championship: any) => {
        const response = await apiGet(
          `/campeonatos/${championship.id}/rodadas`
        );

        const rounds = response?.data || [];
        const matches: any[] = [];

        for (const round of rounds) {
          for (const match of round?.partidas || []) {
            matches.push({
              ...match,
              campeonato: championship,
              rodada_numero:
                match.rodada_numero || round.numero || null,
            });
          }
        }

        return matches;
      })
    );

    const fixtures = results.flat();

    scheduleCache = {
      data: fixtures,
      key: String(new Date().getFullYear()),
      expiresAt: Date.now() + SCHEDULE_CACHE_MS,
    };

    return fixtures;
  })();

  try {
    return await scheduleRequest;
  } finally {
    scheduleRequest = null;
  }
}

/**
 * Junta jogos agendados brasileiros e jogos ao vivo
 * de todos os campeonatos disponíveis.
 */
export async function getMatchesForCard(
  startDate: string,
  endDate: string,
  timezone: string
) {
  const [fixtures, liveData] = await Promise.all([
    getFreeBrazilianFixtures(),
    getLiveMatches(),
  ]);

  const groups = new Map<string, any>();
  const seenMatches = new Set<string>();

  function addMatch(match: any, championship: any) {
    const championshipId = String(
      championship?.id ||
      championship?.nome ||
      'outros'
    );

    if (!groups.has(championshipId)) {
      groups.set(championshipId, {
        id: championship?.id || null,
        name: getChampionshipName(championship),
        logo: championship?.logo_url || '',
        matches: [],
      });
    }

    const id = String(match?.id || '');

    if (id && seenMatches.has(id)) {
      return;
    }

    if (id) {
      seenMatches.add(id);
    }

    groups.get(championshipId).matches.push(match);
  }

  for (const match of fixtures) {
    const dateValue = getMatchDate(match);

    if (!dateValue) {
      continue;
    }

    const localDate = getLocalDate(dateValue, timezone);

    if (localDate >= startDate && localDate <= endDate) {
      addMatch(match, match.campeonato || {});
    }
  }

  for (const league of liveData?.leagues || []) {
    for (const match of league?.matches || []) {
      addMatch(
        {
          ...match,
          isLive: true,
        },
        match.campeonato || {
          id: league.id,
          nome: league.name,
          logo_url: league.logo,
        }
      );
    }
  }

  const leagues = Array.from(groups.values());

  return {
    leagues,
    total: leagues.reduce(
      (total, league) => total + league.matches.length,
      0
    ),
    source: 'dadosfutebol',
    startDate,
    endDate,
  };
}
