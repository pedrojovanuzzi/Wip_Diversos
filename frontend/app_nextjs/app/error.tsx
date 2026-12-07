"use client";

import { startTransition, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

/**
 * Tela de erro para qualquer página que lançar um erro sem tratar (por
 * exemplo, um apiFetch sem .catch() quando o backend cai). Vale para todas as
 * pastas que não tiverem um error.tsx próprio. Erros do layout raiz não passam
 * por aqui.
 *
 * Em produção o Next esconde a mensagem dos erros do servidor e manda só o
 * "digest", que é o código para achar o erro no log do PM2 do Next.
 */
export default function Erro({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const router = useRouter();

  useEffect(() => {
    console.error(error);
  }, [error]);

  // refresh() refaz o page.tsx no servidor; reset() desmonta esta tela.
  const tentarDeNovo = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });

  return (
    <div className="min-h-screen bg-gray-100 flex items-center justify-center p-6">
      <div className="bg-white rounded-lg shadow-lg p-8 max-w-md w-full text-center">
        <h1 className="text-2xl font-bold text-gray-800 mb-2">
          Algo deu errado
        </h1>
        <p className="text-gray-600 mb-4">
          Não foi possível carregar esta página. Tente de novo; se continuar,
          avise o suporte com o código abaixo.
        </p>
        {error.digest && (
          <p className="text-xs text-gray-500 mb-4 font-mono">
            Código: {error.digest}
          </p>
        )}
        <div className="flex gap-2 justify-center">
          <button
            onClick={tentarDeNovo}
            className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
          >
            Tentar de novo
          </button>
          <Link prefetch={false}
            href="/"
            className="bg-gray-200 text-gray-800 px-4 py-2 rounded hover:bg-gray-300"
          >
            Ir para o início
          </Link>
        </div>
      </div>
    </div>
  );
}
