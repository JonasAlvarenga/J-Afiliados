// Contratos dos provedores de IA. Trocar de fornecedor = escrever outro
// adaptador que cumpra estas interfaces e mudar a variável de ambiente.

export interface ResultadoTexto {
  texto: string;
  modelo: string;
  tokensEntrada: number | null;
  tokensSaida: number | null;
}

export interface ResultadoVoz {
  wav: Uint8Array;      // WAV PCM 16-bit mono
  modelo: string;
  voz: string;
}

export interface ProvedorTexto {
  nome: string;
  gerarTexto(prompt: string): Promise<ResultadoTexto>;
}

export interface ProvedorVoz {
  nome: string;
  sintetizar(texto: string, opcoes: { voz?: string; estilo?: string }): Promise<ResultadoVoz>;
}

export class ErroProvedorIA extends Error {
  provedor: string;
  temporario: boolean;
  status: number | null;
  constructor(provedor: string, mensagem: string, temporario: boolean, status: number | null = null) {
    super(mensagem);
    this.provedor = provedor;
    this.temporario = temporario;
    this.status = status;
  }
}
