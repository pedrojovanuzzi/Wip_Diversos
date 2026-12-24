"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import axios from "axios";
import { useRouter } from "next/navigation";

/** De quanto em quanto tempo pergunta ao servidor se a fila mudou. */
const VERIFICAR_MS = 5_000;
/** Mesmo sem mudança, busca tudo de novo (gráficos, consultas de CPF, virada do dia). */
const RECARREGAR_MS = 5 * 60_000;

export type EstadoAoVivo = "ok" | "sem-conexao" | "sessao-vencida";

/**
 * Mantém a fila atualizada sem ninguém mexer (a página fica aberta numa TV).
 * Pergunta só a versão da fila, que é leve, e recarrega a página quando ela é
 * diferente da que está na tela. Assim pega também o que muda direto no MK-Auth.
 * Os filtros, campos em edição e janelas abertas continuam como estavam.
 */
export function useFilaAoVivo({
  token,
  versao,
  pausado,
}: {
  token: string;
  /** Versão da lista que está na tela ("" = falhou ao carregar). */
  versao: string;
  /** Não recarrega enquanto uma alteração está sendo gravada. */
  pausado: boolean;
}): EstadoAoVivo {
  const router = useRouter();
  const [recarregando, startTransition] = useTransition();
  const [estado, setEstado] = useState<EstadoAoVivo>("ok");
  const atual = useRef({ versao, ocupado: false });
  useEffect(() => {
    atual.current = { versao, ocupado: pausado || recarregando };
  }, [versao, pausado, recarregando]);

  useEffect(() => {
    let ativo = true;
    let timer: ReturnType<typeof setTimeout>;
    let ultimaRecarga = Date.now();

    const verificar = async () => {
      let vencida = false;
      // Aba escondida não consulta; ao voltar para ela, verifica na hora.
      if (!document.hidden) {
        try {
          const { data } = await axios.get(`${process.env.REACT_APP_URL}/chamados/fila/versao`, {
            headers: { Authorization: `Bearer ${token}` },
            timeout: 15_000,
          });
          if (!ativo) return;
          setEstado("ok");
          const mudou = data.versao !== atual.current.versao;
          if (!atual.current.ocupado && (mudou || Date.now() - ultimaRecarga > RECARREGAR_MS)) {
            ultimaRecarga = Date.now();
            startTransition(() => router.refresh());
          }
        } catch (e: any) {
          if (!ativo) return;
          vencida = [401, 403].includes(e?.response?.status);
          setEstado(vencida ? "sessao-vencida" : "sem-conexao");
        }
      }
      // Sessão vencida não volta sozinha: precisa entrar de novo.
      if (!vencida) timer = setTimeout(verificar, VERIFICAR_MS);
    };

    const aoVoltar = () => {
      if (document.hidden) return;
      clearTimeout(timer);
      timer = setTimeout(verificar, 0);
    };
    timer = setTimeout(verificar, VERIFICAR_MS);
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      ativo = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [token, router]);

  return estado;
}
