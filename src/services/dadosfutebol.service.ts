
import axios from 'axios';

const BASE_URL = 'https://api.dadosfutebol.com.br/v1';

export async function getLiveMatches() {
  const apiKey = process.env.DADOSFUTEBOL_API_KEY;

  if (!apiKey) {
    throw new Error('DADOSFUTEBOL_API_KEY não configurada na Vercel');
  }

  const response = await axios.get(`${BASE_URL}/partidas/ao-vivo`, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
    },
    timeout: 15000,
  });

  const partidas = response.data?.data || [];
  const grupos = new Map<string, any>();

  for (const partida of partidas) {
    const campeonato = partida.campeonato || {};
    const id = String(campeonato.id || campeonato.nome || 'outros');

    if (!grupos.has(id)) {
      grupos.set(id, {
        id: campeonato.id || null,
        name: campeonato.nome || 'Outros campeonatos',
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

  const leagues = Array.from(grupos.values());

  return {
    leagues,
    total: partidas.length,
    date: new Date().toISOString().split('T')[0],
    source: 'dadosfutebol',
    message: response.data?.meta?.mensagem || null,
  };
}
