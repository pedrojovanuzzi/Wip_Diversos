import { DataSource } from "typeorm";

const ESPERA_INICIAL_MS = 5_000;
const ESPERA_MAXIMA_MS = 60_000;

/**
 * Inicializa o DataSource e, se o banco não responder (MySQL reiniciando,
 * fora do ar no boot da máquina), tenta de novo até conseguir, esperando
 * 5 s, 10 s, 20 s... até 60 s entre as tentativas.
 *
 * Sem isso, uma falha no boot deixava o DataSource sem metadados para
 * sempre: toda consulta dava "No metadata for X was found" até alguém
 * reiniciar o processo. O pool que falhou é fechado pelo próprio TypeORM,
 * então chamar initialize() de novo é seguro.
 */
export async function iniciarComRetentativa(
  ds: DataSource,
  nome: string,
): Promise<DataSource> {
  let espera = ESPERA_INICIAL_MS;
  for (let tentativa = 1; ; tentativa++) {
    try {
      await ds.initialize();
      if (tentativa > 1) {
        console.log(`[${nome}] Conectado na tentativa ${tentativa}.`);
      }
      return ds;
    } catch (err: any) {
      if (ds.isInitialized) throw err; // falhou depois de conectar: não é queda do banco
      console.error(
        `Error during ${nome} initialization (tentativa ${tentativa}; ` +
          `nova tentativa em ${espera / 1000}s):`,
        err?.code || err?.message || err,
      );
      await new Promise((r) => setTimeout(r, espera));
      espera = Math.min(espera * 2, ESPERA_MAXIMA_MS);
    }
  }
}
