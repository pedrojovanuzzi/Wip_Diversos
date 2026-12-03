import { useEffect, useRef, useState } from "react";
import axios from "axios";
import moment from "moment";
import { Link } from "react-router-dom";
import { useReactToPrint } from "react-to-print";
import { AiOutlinePrinter } from "react-icons/ai";
import { NavBar } from "../../../components/navbar/NavBar";
import { useAuth } from "../../../context/AuthContext";

interface Employee {
  id: number;
  name: string;
  role: string | null;
  cpf: string | null;
  active: boolean;
}

/** Folha com a lista de colaboradores do ponto (nome, CBO, CPF, ativo), para imprimir ou salvar em PDF. */
export const EmployeeListReport = () => {
  const { user } = useAuth();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState("");

  useEffect(() => {
    axios
      .get(`${process.env.REACT_APP_URL}/time-tracking/employee`, {
        headers: { Authorization: `Bearer ${user?.token}` },
      })
      .then((res) =>
        setEmployees(
          [...res.data].sort((a: Employee, b: Employee) =>
            (a.name || "").trim().localeCompare((b.name || "").trim(), "pt-BR", { sensitivity: "base" }),
          ),
        ),
      )
      .catch((e) => {
        console.error(e);
        setErro("Erro ao buscar colaboradores.");
      })
      .finally(() => setLoading(false));
  }, [user?.token]);

  const componentRef = useRef<HTMLDivElement>(null);
  const handlePrint = useReactToPrint({
    contentRef: componentRef,
    documentTitle: `Colaboradores_${moment().format("YYYY-MM-DD")}`,
    pageStyle: `
      @page { size: A4; margin: 12mm; }
      @media print {
        html, body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      }
    `,
  });

  return (
    <>
      <NavBar></NavBar>
      <div className="p-8 bg-gray-100 min-h-screen">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <h1 className="text-3xl font-bold text-gray-800">Colaboradores</h1>
          <div className="flex gap-2">
            <Link
              to="/TimeTracking/Report"
              className="bg-gray-200 text-gray-800 px-4 py-2 rounded hover:bg-gray-300"
            >
              Voltar ao Relatório Mensal
            </Link>
            <button
              onClick={() => handlePrint()}
              disabled={loading || employees.length === 0}
              className="bg-purple-600 text-white px-4 py-2 rounded hover:bg-purple-700 disabled:opacity-50 flex items-center gap-2"
            >
              <AiOutlinePrinter /> Imprimir / PDF
            </button>
          </div>
        </div>

        {erro && <p className="text-red-600 mb-4">{erro}</p>}

        <div className="bg-white p-8 shadow-lg mx-auto max-w-4xl" ref={componentRef}>
          <div className="text-center border-b pb-2 mb-2">
            <p className="text-base font-bold uppercase">WIP TELECOM MULTIMIDIA EIRELI</p>
            <p className="text-sm">CNPJ: 20.843.290/0001-42</p>
            <h2 className="text-sm font-bold uppercase mt-3">Relação de Colaboradores</h2>
            <p className="text-xs text-gray-600">
              Emitido em {moment().format("DD/MM/YYYY HH:mm")}
            </p>
          </div>

          <table className="w-full border-collapse border border-gray-300 text-xs">
            <thead>
              <tr className="bg-gray-100">
                <th className="border border-gray-300 p-2 text-left">Nome do Colaborador</th>
                <th className="border border-gray-300 p-2 text-left">CBO</th>
                <th className="border border-gray-300 p-2 text-left">CPF</th>
                <th className="border border-gray-300 p-2 text-center">Ativo no Sistema</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={4} className="p-4 text-center text-gray-500">
                    Carregando...
                  </td>
                </tr>
              ) : employees.length === 0 ? (
                <tr>
                  <td colSpan={4} className="p-4 text-center text-gray-500">
                    Nenhum colaborador cadastrado.
                  </td>
                </tr>
              ) : (
                employees.map((e) => (
                  <tr key={e.id}>
                    <td className="border border-gray-300 p-2">{e.name}</td>
                    <td className="border border-gray-300 p-2">{e.role || "-"}</td>
                    <td className="border border-gray-300 p-2">{e.cpf || "-"}</td>
                    <td className="border border-gray-300 p-2 text-center">
                      {e.active ? "Ativo" : "Inativo"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {!loading && employees.length > 0 && (
            <p className="text-xs text-gray-600 mt-2">
              Total: {employees.length} colaborador(es) —{" "}
              {employees.filter((e) => e.active).length} ativo(s)
            </p>
          )}
        </div>
      </div>
    </>
  );
};
