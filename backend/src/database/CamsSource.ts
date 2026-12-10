import { DataSource } from "typeorm";
import { iniciarComRetentativa } from "./iniciarComRetentativa";
import dotenv from "dotenv";
import path from "path";
import { CameraCliente } from "../entities/CameraCliente";
import { Camera } from "../entities/Camera";
import { CameraPlano } from "../entities/CameraPlano";

dotenv.config({ path: path.resolve(__dirname, "../../.env") });

/**
 * Banco dedicado das câmeras (wip_cams). Guarda os clientes-câmera e as
 * câmeras cadastradas (tabelas camera_clientes e cameras). Mantido separado
 * do banco principal (wip_diversos).
 */
const CamsSource = new DataSource({
  type: "mysql",
  host: process.env.DATABASE_HOST_CAMS,
  port: 3306,
  username: process.env.DATABASE_USERNAME_CAMS,
  password: process.env.DATABASE_PASSWORD_CAMS,
  database: process.env.DATABASE_CAMS,
  entities: [CameraCliente, Camera, CameraPlano],
  synchronize: false,
  extra: {
    connectTimeout: 60_000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
  },
});

iniciarComRetentativa(CamsSource, "Cams Source")
  .then(async () => {
    console.log("Cams Source (wip_cams) has been initialized!");
    // Planos de armazenamento: tabela camera_planos, compartilhada com o
    // portal Wip_Cams. Sem isso a lista embutida seria a única referência.
    const { iniciarPlanosDeArmazenamento } = await import(
      "../config/cameraStoragePlans"
    );
    await iniciarPlanosDeArmazenamento();
  })
  .catch((err) => {
    console.error("Error during Cams Source initialization", err);
  });

export default CamsSource;
