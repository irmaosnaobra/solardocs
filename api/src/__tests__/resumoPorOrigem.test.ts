import { describe, it, expect } from 'vitest';
import {
  classificarReunioes, classificarNota1, formatarReunioes, formatarNota1,
} from '../services/instagram/resumoPorOrigem';

const card = (created_by: string, src: string | null = null) => ({ created_by, src });

describe('resumo do dia: reuniões por origem', () => {
  it('um card de cada uma das 6 etiquetas cai no balde certo', () => {
    const r = classificarReunioes([
      card('lp_eletroposto'),            // EP Tráfego
      card('lp_eletroposto', 'bio'),     // EP Bio
      card('lp_eletroposto', 'dm'),      // EP Organic
      card('lp_solar'),                  // Solar Tráfego
      card('lp_solar', 'bio'),           // Solar Bio
      card('manychat'),                  // Solar Organic
    ]);
    expect(r).toEqual({
      total: 6,
      eletroposto: { trafego: 1, bio: 1, dm: 1 },
      solar: { trafego: 1, bio: 1, dm: 1 },
      outros: 0,
      saiu: { eletroposto: 0, solar: 0 },
    });
  });

  it('etiqueta fora das 6 vai para "outros" e conta no total', () => {
    const r = classificarReunioes([card('prosp_eletroposto'), card('crm-bulk'), card(''), card('lp_solar')]);
    expect(r.total).toBe(4);
    expect(r.outros).toBe(3);
    expect(r.solar.trafego).toBe(1);
  });

  it('formata no modelo pedido, com "Outros" só quando maior que 0', () => {
    const r = classificarReunioes([
      card('lp_eletroposto'), card('lp_eletroposto'), card('lp_eletroposto', 'bio'),
      card('manychat'), card('prosp_solar'),
    ]);
    expect(formatarReunioes(r)).toEqual([
      '*REUNIÕES MARCADAS HOJE:* 5',
      'Eletroposto: tráfego 2 · bio 1 · DM 0',
      'Solar: tráfego 0 · bio 0 · DM 1',
      'Outros: 1',
    ]);
  });

  it('dia sem reunião: tudo 0 e sem a linha "Outros"', () => {
    expect(formatarReunioes(classificarReunioes([]))).toEqual([
      '*REUNIÕES MARCADAS HOJE:* 0',
      'Eletroposto: tráfego 0 · bio 0 · DM 0',
      'Solar: tráfego 0 · bio 0 · DM 0',
    ]);
  });
});

describe('resumo do dia: quem saiu sem marcar', () => {
  const obsSaiu = 'LP SOLAR QUIZ · SAIU SEM MARCAR · Casa · LIGAÇÃO\nOnde: Casa';
  const saiuSolar = { created_by: 'lp_solar', src: 'bio', observacao: obsSaiu };

  it('sai do total e dos canais e vira linha à parte', () => {
    const r = classificarReunioes([
      card('lp_eletroposto'),
      { created_by: 'lp_solar', src: null, observacao: 'LP SOLAR QUIZ · Casa · LIGAÇÃO' }, // marcou: conta
      saiuSolar, saiuSolar,
      card('saiu_eletroposto'),
    ]);
    expect(r.total).toBe(2);
    expect(r.eletroposto).toEqual({ trafego: 1, bio: 0, dm: 0 });
    expect(r.solar).toEqual({ trafego: 1, bio: 0, dm: 0 });
    expect(r.outros).toBe(0);
    expect(r.saiu).toEqual({ eletroposto: 1, solar: 2 });
    expect(formatarReunioes(r)).toEqual([
      '*REUNIÕES MARCADAS HOJE:* 2',
      'Eletroposto: tráfego 1 · bio 0 · DM 0',
      'Solar: tráfego 1 · bio 0 · DM 0',
      'Saíram sem marcar (viraram ligação): Eletroposto 1 · Solar 2',
    ]);
  });

  it('a marca só vale na 1ª linha e só em lp_solar', () => {
    const r = classificarReunioes([
      { created_by: 'lp_solar', src: null, observacao: 'LP SOLAR QUIZ · Casa\nobs: ligou, saiu sem marcar de novo SAIU SEM MARCAR' },
      { created_by: 'lead-meta', src: null, observacao: obsSaiu },
    ]);
    expect(r.saiu).toEqual({ eletroposto: 0, solar: 0 });
    expect(r.total).toBe(2);
    expect(formatarReunioes(r).some((l) => l.startsWith('Saíram'))).toBe(false);
  });
});

describe('resumo do dia: NOTA 1 por origem', () => {
  it('separa só a DM (instagram_dm); o resto fica em "demais"', () => {
    const n = classificarNota1([
      { origem: 'instagram_dm' }, { origem: 'INSTAGRAM_DM ' },
      { origem: 'lp_eletroposto' }, { origem: 'agenda_sem_resposta' }, { origem: null },
    ]);
    expect(n).toEqual({ total: 5, dm: 2, demais: 3 });
    expect(formatarNota1(n)).toBe('Eletroposto nota 1 (sem local): 5 · DM 2 · tráfego e bio 3');
  });

  it('tudo zero', () => {
    expect(formatarNota1(classificarNota1([]))).toBe('Eletroposto nota 1 (sem local): 0 · DM 0 · tráfego e bio 0');
  });
});
