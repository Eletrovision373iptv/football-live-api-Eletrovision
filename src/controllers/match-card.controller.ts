
import { Request, Response } from 'express';
import { fotmobService } from '../services/fotmob.service';
import { config } from '../config/env';
import { sendSuccess, sendError } from '../utils/response';
import { CACHE_MEDIUM } from '../middleware/cache';

function getLocalDate(timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const year = parts.find(p => p.type === 'year')?.value || '';
  const month = parts.find(p => p.type === 'month')?.value || '';
  const day = parts.find(p => p.type === 'day')?.value || '';

  return `${year}-${month}-${day}`;
}

function addDays(date: string, amount: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const result = new Date(Date.UTC(year, month - 1, day + amount));

  return [
    result.getUTCFullYear(),
    String(result.getUTCMonth() + 1).padStart(2, '0'),
    String(result.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

function formatMatchDate(utcTime: string, timezone: string) {
  if (!utcTime) {
    return { data_jogo: '', horario: '' };
  }

  const date = new Date(utcTime);

  if (Number.isNaN(date.getTime())) {
    return { data_jogo: '', horario: '' };
  }

  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: timezone,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const get = (type: string) =>
    parts.find(part => part.type === type)?.value || '';

  return {
    data_jogo: `${get('day')}/${get('month')}/${get('year')}`,
    horario: `${get('hour')}:${get('minute')}`,
  };
}

function mapMatch(match: any, league: any, timezone: string) {
  const status = match?.status || {};

  const aoVivo =
    match?.isLive === true ||
    status.ongoing === true ||
    (status.started === true &&
      status.finished !== true &&
      status.cancelled !== true);

  let situacao = 'agendado';

  if (status.finished === true) {
    situacao = 'encerrado';
  } else if (aoVivo) {
    situacao = 'ao_vivo';
  }

  const placarDisponivel =
    status.started === true ||
    status.finished === true ||
    aoVivo;

  const dataHora = formatMatchDate(status.utcTime || '', timezone);

  return {
    id: String(match?.id || ''),
    competicao: league?.name || 'Outros',
    img_competicao_url: league?.logo || '',
    data_jogo: dataHora.data_jogo,
    horario: dataHora.horario,
    time1: match?.home?.name || '',
    time2: match?.away?.name || '',
    img_time1_url: match?.home?.logo || '',
    img_time2_url: match?.away?.logo || '',
    status: situacao,
    placar_time1: placarDisponivel
      ? String(match?.home?.score ?? '')
      : '',
    placar_time2: placarDisponivel
      ? String(match?.away?.score ?? '')
      : '',
    canais: [],
  };
}

export const matchCardController = {
  getCard: async (req: Request, res: Response) => {
    try {
      const timezone =
        String(req.query.timezone || config.defaultTimezone);

      const ccode3 =
        String(req.query.ccode3 || config.defaultCcode3);

      const hoje = getLocalDate(timezone);
      const ontem = addDays(hoje, -1);
      const amanha = addDays(hoje, 1);

      const resultado = await fotmobService.getMatchesByDateRange(
        ontem,
        amanha,
        timezone,
        ccode3
      );

      const jogos: any[] = [];

      for (const liga of resultado?.leagues || []) {
        for (const partida of liga?.matches || []) {
          jogos.push(mapMatch(partida, liga, timezone));
        }
      }

      jogos.sort((a, b) => {
        const parseDate = (jogo: any) => {
          const [dia, mes, ano] = (jogo.data_jogo || '').split('/');
          const [hora, minuto] = (jogo.horario || '00:00').split(':');

          if (!dia || !mes || !ano) return 0;

          return new Date(
            Number(ano),
            Number(mes) - 1,
            Number(dia),
            Number(hora),
            Number(minuto)
          ).getTime();
        };

        return parseDate(a) - parseDate(b);
      });

      sendSuccess(
        res,
        {
          jogos,
          total: jogos.length,
          ontem,
          hoje,
          amanha,
        },
        'fotmob-card',
        CACHE_MEDIUM
      );
    } catch (error: any) {
      console.error('[MatchCardController] getCard error:', error.message);
      sendError(res, 'Failed to fetch matches for card');
    }
  },
};
