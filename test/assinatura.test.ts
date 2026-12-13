import { assinar, verificarAssinatura } from '../src/pedidos/assinatura.js';

const SEGREDO = 'segredo-de-teste-com-pelo-menos-32-caracteres';
const AGORA = 1_765_620_000;
const corpo = Buffer.from('{"id":"LOJA-1"}');

function verificar(sobrescrever: Partial<Parameters<typeof verificarAssinatura>[0]> = {}) {
  const timestamp = String(AGORA);
  return verificarAssinatura({
    segredo: SEGREDO,
    timestamp,
    assinatura: assinar(SEGREDO, timestamp, corpo),
    corpo,
    agoraEmSegundos: AGORA,
    toleranciaSegundos: 300,
    ...sobrescrever,
  });
}

describe('verificarAssinatura', () => {
  it('aceita assinatura correta', () => {
    expect(verificar()).toEqual({ valida: true });
  });

  it('aceita timestamp dentro da tolerância, para mais ou para menos', () => {
    expect(verificar({ agoraEmSegundos: AGORA + 300 }).valida).toBe(true);
    expect(verificar({ agoraEmSegundos: AGORA - 300 }).valida).toBe(true);
  });

  it('recusa timestamp fora da tolerância (replay)', () => {
    expect(verificar({ agoraEmSegundos: AGORA + 301 })).toEqual({ valida: false, motivo: 'timestamp-expirado' });
  });

  it('recusa quando falta cabeçalho', () => {
    expect(verificar({ assinatura: undefined })).toEqual({ valida: false, motivo: 'cabecalho-ausente' });
    expect(verificar({ timestamp: undefined })).toEqual({ valida: false, motivo: 'cabecalho-ausente' });
  });

  it('recusa timestamp que não é número', () => {
    expect(verificar({ timestamp: '2026-12-13' })).toEqual({ valida: false, motivo: 'timestamp-invalido' });
  });

  it('recusa corpo alterado depois de assinado', () => {
    expect(verificar({ corpo: Buffer.from('{"id":"LOJA-2"}') })).toEqual({ valida: false, motivo: 'assinatura-incorreta' });
  });

  it('recusa assinatura feita com outro segredo ou de tamanho diferente', () => {
    expect(verificar({ assinatura: assinar('outro-segredo', String(AGORA), corpo) }).valida).toBe(false);
    expect(verificar({ assinatura: 'sha256=abc' }).valida).toBe(false);
  });
});
