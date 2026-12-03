import { AiOutlineLoading3Quarters } from "react-icons/ai";

/**
 * Aparece na hora em que o usuário abre uma página, enquanto o page.tsx dela
 * confere o login e busca os dados no backend. Vale para todas as pastas que
 * não tiverem um loading.tsx próprio.
 *
 * Não busca nada: precisa aparecer imediatamente. Por isso não tem NavBar
 * (ela depende do usuário); a página real a traz junto quando termina.
 */
export default function Loading() {
  return (
    <div
      className="min-h-screen bg-gray-100 flex flex-col items-center justify-center gap-3 text-gray-600"
      role="status"
      aria-live="polite"
    >
      <AiOutlineLoading3Quarters className="animate-spin text-4xl text-blue-600" />
      <p className="text-sm">Carregando...</p>
    </div>
  );
}
