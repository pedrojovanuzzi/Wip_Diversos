import { Request, Response } from "express";
import { identificarClientesPon, listarArealva } from "../services/oltArealva";

const forcar = (req: Request) => ["1", "true"].includes(String(req.query.atualizar || ""));

class OltArealva {
  /** Todas as ONUs da OLT Arealva com o RX e o cliente. `?atualizar=1` ignora o cache de 60 s. */
  public listar = async (req: Request, res: Response) => {
    try {
      res.json(await listarArealva(forcar(req)));
    } catch (e: any) {
      console.error("OLT Arealva:", e?.message || e);
      res.status(502).json({ message: e?.message || "Erro ao consultar a OLT Arealva." });
    }
  };

  /** Lê a WAN das ONUs online de uma PON para achar o cliente; devolve a lista inteira. */
  public clientesPon = async (req: Request, res: Response) => {
    const slot = Number(req.params.slot);
    const pon = Number(req.params.pon);
    if (!Number.isInteger(slot) || !Number.isInteger(pon) || slot < 1 || pon < 1 || slot > 32 || pon > 32) {
      res.status(400).json({ message: "Slot ou PON inválido." });
      return;
    }
    try {
      res.json(await identificarClientesPon(slot, pon));
    } catch (e: any) {
      console.error("OLT Arealva:", e?.message || e);
      res.status(502).json({ message: e?.message || "Erro ao consultar a OLT Arealva." });
    }
  };
}

export default new OltArealva();
