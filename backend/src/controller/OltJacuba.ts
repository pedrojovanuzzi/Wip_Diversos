import { Request, Response } from "express";
import { lerOltJacuba } from "../services/oltJacuba";

class OltJacuba {
  /** Lista as ONUs da OLT Jacuba com sinal e cliente. `?atualizar=1` relê tudo; `?pon=6` lê essa PON primeiro. */
  public listar = async (req: Request, res: Response) => {
    try {
      const forcar = ["1", "true"].includes(String(req.query.atualizar || ""));
      // `?pon=6`: a PON aberta na tela tem o sinal lido primeiro.
      res.json(await lerOltJacuba(forcar, Number(req.query.pon) || undefined));
    } catch (e: any) {
      console.error("OLT Jacuba:", e?.message || e);
      res.status(502).json({ message: e?.message || "Erro ao consultar a OLT Jacuba." });
    }
  };
}

export default new OltJacuba();
