import { Request, Response } from "express";
import { lerOltJacuba } from "../services/oltJacuba";

class OltJacuba {
  /** Lista as ONUs da OLT Jacuba com sinal e cliente. `?atualizar=1` ignora o cache de 60 s. */
  public listar = async (req: Request, res: Response) => {
    try {
      const forcar = ["1", "true"].includes(String(req.query.atualizar || ""));
      res.json(await lerOltJacuba(forcar));
    } catch (e: any) {
      console.error("OLT Jacuba:", e?.message || e);
      res.status(502).json({ message: e?.message || "Erro ao consultar a OLT Jacuba." });
    }
  };
}

export default new OltJacuba();
