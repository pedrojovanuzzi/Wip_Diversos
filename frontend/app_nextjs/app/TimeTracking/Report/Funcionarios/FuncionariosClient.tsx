"use client";

import { useRef } from "react";
import Link from "next/link";
import moment from "moment";
import { useReactToPrint } from "react-to-print";
import { AiOutlinePrinter } from "react-icons/ai";
import NavBar from "@/components/NavBar";
import type { User } from "@/lib/auth";

export interface Employee {
  id: number;
  name: string;
  role: string | null;
  cpf: string | null;
  active: boolean;
}

/**
 * Origem: frontend/app/src/pages/TimeTracking/Reports/EmployeeListReport.tsx
 * Folha com a lista de colaboradores do ponto (nome, CBO, CPF, ativo), para imprimir ou salvar em PDF.
 * Os funcionários chegam do page.tsx.
 */
export default function FuncionariosClient({
  user,
  funcionarios: employees,
  erro,
}: {
  user: User;
  funcionarios: Employee[];
  erro: boolean;
}) {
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
      <NavBar user={user} />
      <div className="p-8 bg-gray-100 min-h-screen">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <h1 className="text-3xl font-bold text-gray-800">Colaboradores</h1>
          <div className="flex gap-2">
            <Link prefetch={false}
              href="/TimeTracking/Report"
              className="bg-gray-200 text-gray-800 px-4 py-2 rounded hover:bg-gray-300"
            >
              Voltar ao Relatório Mensal
            </Link>
            <button
              onClick={() => handlePrint()}
              disabled={employees.length === 0}
              className="bg-purple-600 text-white px-4 py-2 rounded hover:bg-purple-700 disabled:opacity-50 flex items-center gap-2"
            >
              <AiOutlinePrinter /> Imprimir / PDF
            </button>
          </div>
        </div>

        {erro && <p className="text-red-600 mb-4">Erro ao buscar colaboradores.</p>}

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
              {employees.length === 0 ? (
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

          {employees.length > 0 && (
            <p className="text-xs text-gray-600 mt-2">
              Total: {employees.length} colaborador(es) —{" "}
              {employees.filter((e) => e.active).length} ativo(s)
            </p>
          )}
        </div>
      </div>
    </>
  );
}
