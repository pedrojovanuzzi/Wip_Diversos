"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import axios from "axios";
import NavBar from "@/components/NavBar";
import type { User } from "@/lib/auth";
import { FaTrash } from "react-icons/fa";
import { escaparHtml } from "@/lib/escaparHtml";

// Fix Leaflet default icon issue
// @ts-ignore
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: require("leaflet/dist/images/marker-icon-2x.png"),
  iconUrl: require("leaflet/dist/images/marker-icon.png"),
  shadowUrl: require("leaflet/dist/images/marker-shadow.png"),
});

export interface PhoneDevice {
  id: number;
  device_id: string;
  person_name: string;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  battery: number | null;
  active: boolean;
  last_position_at: string | null;
  created_at: string;
  updated_at: string;
}

const REFRESH_INTERVAL_MS = 10_000;
/** Zoom com que a página abre: a cidade e as vizinhas. */
const ZOOM_INICIAL = 12;

/** Valor do meio: um celular longe dos outros não puxa o centro do mapa. */
const mediana = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

function minutesSince(iso: string | null): string {
  if (!iso) return "sem dados";
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diffMin = Math.max(0, Math.floor((now - then) / 60_000));
  if (diffMin === 0) return "há poucos segundos";
  if (diffMin === 1) return "há 1 minuto";
  if (diffMin < 60) return `há ${diffMin} minutos`;
  const hours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (hours < 24) return `há ${hours}h ${mins}min`;
  const days = Math.floor(hours / 24);
  return `há ${days} dia${days > 1 ? "s" : ""}`;
}

/** Igual, em poucas letras, para a lista. */
function tempoCurto(iso: string | null): string {
  if (!iso) return "sem dados";
  const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min === 0) return "agora";
  if (min < 60) return `${min} min`;
  const horas = Math.floor(min / 60);
  return horas < 24 ? `${horas} h` : `${Math.floor(horas / 24)} d`;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function colorFromString(s: string): string {
  let hash = 0;
  for (let i = 0; i < s.length; i++) {
    hash = s.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 65%, 45%)`;
}

const ONLINE_THRESHOLD_MS = 2 * 60_000;

function isOnline(iso: string | null): boolean {
  if (!iso) return false;
  return Date.now() - new Date(iso).getTime() < ONLINE_THRESHOLD_MS;
}

const OCULTAR_APOS_MS = 12 * 60 * 60_000;

/** Mais de 12 horas sem mandar posição (quem nunca mandou conta desde o cadastro). */
const semConectar = (d: PhoneDevice) =>
  Date.now() - new Date(d.last_position_at ?? d.created_at).getTime() >= OCULTAR_APOS_MS;

/** Muda a cada posição: o "mostrar assim mesmo" só vale até o celular voltar. */
const chaveParado = (d: PhoneDevice) => `${d.device_id}|${d.last_position_at}`;

function buildMarkerIcon(name: string, online: boolean): L.DivIcon {
  const initials = getInitials(name);
  const bg = colorFromString(name);
  const ring = online ? "#22c55e" : "#9ca3af";
  const pulse = online
    ? `<span class="pl-pulse" style="background:${ring};"></span>`
    : "";
  const html = `
    <div class="pl-marker">
      ${pulse}
      <div class="pl-avatar" style="background:${bg}; box-shadow: 0 0 0 2px ${ring}, 0 2px 6px rgba(0,0,0,0.25);">
        <span>${escaparHtml(initials)}</span>
      </div>
      <div class="pl-name">${escaparHtml(name)}</div>
    </div>
  `;
  return L.divIcon({
    html,
    className: "pl-marker-wrapper",
    // O centro da bolinha fica em cima da posição.
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -34],
  });
}

/** Espaço de um marcador na tela (px): do alto do nome até a base da bolinha. */
const ALTURA_MARCADOR = 58;
/** Largura do nome na etiqueta (letra de 11px) ou da bolinha, a maior. */
const larguraMarcador = (nome: string) => Math.max(34, nome.length * 7 + 20);

/**
 * Afasta os marcadores que se sobrepõem, em pixels, só o necessário. Quem está
 * no mesmo ponto vai cada um para um lado, sempre na mesma ordem, para as
 * bolinhas não trocarem de lugar a cada atualização.
 */
function separar(itens: { x: number; y: number; largura: number }[]) {
  // Quem está no mesmo ponto começa numa espiral, para o grupo se abrir em
  // volta dele e não numa fila só.
  const p = itens.map((item, i) => {
    const k = itens.slice(0, i).filter((o) => Math.hypot(o.x - item.x, o.y - item.y) < 4).length;
    if (!k) return { ...item };
    const raio = 8 * Math.sqrt(k);
    const angulo = (k - 1) * 2.4; // ângulo áureo: não repete direção
    return { ...item, x: item.x + raio * Math.cos(angulo), y: item.y + raio * Math.sin(angulo) };
  });
  for (let volta = 0; volta < 200; volta++) {
    let mexeu = false;
    for (let i = 0; i < p.length; i++) {
      for (let j = i + 1; j < p.length; j++) {
        const dx = p[j].x - p[i].x;
        const dy = p[j].y - p[i].y;
        const largura = (p[i].largura + p[j].largura) / 2;
        const faltaX = largura - Math.abs(dx);
        const faltaY = ALTURA_MARCADOR - Math.abs(dy);
        if (faltaX <= 0.5 || faltaY <= 0.5) continue;
        mexeu = true;
        // Na direção em que já estão mais afastados (no mesmo ponto, lado a
        // lado), metade para cada um.
        if (faltaX / largura <= faltaY / ALTURA_MARCADOR) {
          const d = ((dx < 0 ? -1 : 1) * faltaX) / 2;
          p[i].x -= d;
          p[j].x += d;
        } else {
          const d = ((dy < 0 ? -1 : 1) * faltaY) / 2;
          p[i].y -= d;
          p[j].y += d;
        }
      }
    }
    if (!mexeu) break;
  }
  return p;
}

const HIDDEN_STORAGE_KEY = "phone-location:hidden-devices";

function loadHidden(): Set<string> {
  try {
    const raw = localStorage.getItem(HIDDEN_STORAGE_KEY);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

function saveHidden(set: Set<string>) {
  try {
    localStorage.setItem(HIDDEN_STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    // ignore
  }
}

/**
 * Origem: frontend/app/src/pages/PhoneLocation/PhoneLocationMap.tsx
 * Carregado com ssr: false (Leaflet e o "há X minutos"). A 1ª lista chega do
 * page.tsx; depois atualiza sozinha pelo navegador.
 */
export default function PhoneLocationMap({
  user,
  iniciais,
}: {
  user: User;
  iniciais: PhoneDevice[];
}) {
  const [devices, setDevices] = useState<PhoneDevice[]>(iniciais);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(() => loadHidden());
  // Parados há mais de 12 h que a pessoa abriu no olhinho mesmo assim.
  const [mostrados, setMostrados] = useState<Set<string>>(new Set());
  // Oculto pela pessoa ou, sozinho, por estar há mais de 12 h sem conectar.
  const estaOculto = useCallback(
    (d: PhoneDevice) =>
      hidden.has(d.device_id) || (semConectar(d) && !mostrados.has(chaveParado(d))),
    [hidden, mostrados],
  );

  const mapRef = useRef<L.Map | null>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  // Celulares no mapa e as linhas que ligam os afastados à posição real.
  const noMapaRef = useRef<PhoneDevice[]>([]);
  const linhasRef = useRef<L.LayerGroup | null>(null);
  const centralizadoRef = useRef(false);
  const [, setTick] = useState(0);
  const podeRemover = user.permission >= 5;
  const [removendo, setRemovendo] = useState<number | null>(null);
  // Uma atualização que já estava a caminho não traz de volta o removido.
  const removidosRef = useRef<Set<number>>(new Set());

  const alternarOculto = (d: PhoneDevice) => {
    const mostrar = estaOculto(d);
    const parado = semConectar(d);
    if (parado) {
      const next = new Set(mostrados);
      if (mostrar) next.add(chaveParado(d));
      else next.delete(chaveParado(d));
      setMostrados(next);
    }
    // Ocultar um parado não entra aqui: ele tem que voltar sozinho ao conectar.
    if (mostrar || !parado) {
      const next = new Set(hidden);
      if (mostrar) next.delete(d.device_id);
      else next.add(d.device_id);
      saveHidden(next);
      setHidden(next);
    }
  };

  const showAll = () => {
    const next = new Set<string>();
    saveHidden(next);
    setHidden(next);
    setMostrados(new Set(devices.filter(semConectar).map(chaveParado)));
  };

  const api = useMemo(
    () => `${process.env.REACT_APP_URL}/phone-location`,
    [],
  );

  const fetchDevices = useCallback(async () => {
    if (!user?.token) return;
    try {
      setLoading(true);
      const res = await axios.get<PhoneDevice[]>(api, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      setDevices(res.data.filter((d) => !removidosRef.current.has(d.id)));
      setError(null);
    } catch (err) {
      console.error(err);
      setError("Não foi possível carregar os dispositivos.");
    } finally {
      setLoading(false);
    }
  }, [api, user?.token]);

  const remover = async (d: PhoneDevice) => {
    if (
      !window.confirm(
        `Remover o celular de ${d.person_name} do rastreamento? Ele some do mapa para todos e as novas posições dele deixam de ser gravadas.`,
      )
    )
      return;
    setRemovendo(d.id);
    try {
      await axios.delete(`${api}/${d.id}`, {
        headers: { Authorization: `Bearer ${user.token}` },
      });
      removidosRef.current.add(d.id);
      setDevices((prev) => prev.filter((x) => x.id !== d.id));
      setError(null);
    } catch (err) {
      console.error(err);
      setError(`Não foi possível remover o celular de ${d.person_name}.`);
    } finally {
      setRemovendo(null);
    }
  };

  // Põe cada marcador no lugar, afastando os que se sobrepõem no zoom atual.
  const posicionar = useCallback(() => {
    const map = mapRef.current;
    const linhas = linhasRef.current;
    if (!map || !linhas) return;
    linhas.clearLayers();
    const zoom = map.getZoom();
    const reais = noMapaRef.current.map((d) => L.latLng(d.latitude!, d.longitude!));
    const pontos = reais.map((p) => map.project(p, zoom));
    const lugares = separar(
      pontos.map((p, i) => ({
        x: p.x,
        y: p.y,
        largura: larguraMarcador(noMapaRef.current[i].person_name),
      })),
    );
    noMapaRef.current.forEach((d, i) => {
      const afastado = Math.hypot(lugares[i].x - pontos[i].x, lugares[i].y - pontos[i].y) > 2;
      const lugar = afastado ? map.unproject(L.point(lugares[i].x, lugares[i].y), zoom) : reais[i];
      markersRef.current.get(d.device_id)?.setLatLng(lugar);
      if (!afastado) return;
      const cor = colorFromString(d.person_name);
      L.polyline([reais[i], lugar], { color: cor, weight: 2, interactive: false }).addTo(linhas);
      L.circleMarker(reais[i], {
        radius: 4, color: "#fff", weight: 1.5, fillColor: cor, fillOpacity: 1, interactive: false,
      }).addTo(linhas);
    });
  }, []);

  // init map
  useEffect(() => {
    if (mapContainerRef.current && !mapRef.current) {
      const map = L.map(mapContainerRef.current, {
        worldCopyJump: true,
      }).setView([0, 0], 2);

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
      }).addTo(map);

      mapRef.current = map;
      linhasRef.current = L.layerGroup().addTo(map);
      map.on("zoomend", posicionar);
    }
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, [posicionar]);

  // auto-refresh (a 1ª lista já veio do servidor)
  useEffect(() => {
    const id = setInterval(fetchDevices, REFRESH_INTERVAL_MS);
    return () => clearInterval(id);
  }, [fetchDevices]);

  // re-render a cada 30s para atualizar "há X minutos"
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  // render / sync markers when devices change (sem flicker)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const posicoes: [number, number][] = [];
    const seen = new Set<string>();

    devices.forEach((d) => {
      if (d.latitude == null || d.longitude == null) return;
      if (estaOculto(d)) return;
      seen.add(d.device_id);

      const online = isOnline(d.last_position_at);
      const statusColor = online ? "#16a34a" : "#6b7280";
      const statusLabel = online ? "Online" : "Offline";
      const popupHtml = `
        <div class="pl-popup">
          <div class="pl-popup-head">
            <div class="pl-popup-avatar" style="background:${colorFromString(d.person_name)};">
              ${escaparHtml(getInitials(d.person_name))}
            </div>
            <div class="pl-popup-heading">
              <strong>${escaparHtml(d.person_name)}</strong>
              <span class="pl-popup-status" style="color:${statusColor};">
                <span class="pl-popup-dot" style="background:${statusColor};"></span>
                ${statusLabel} · ${minutesSince(d.last_position_at)}
              </span>
            </div>
          </div>
          <div class="pl-popup-body">
            <div class="pl-popup-row">
              <span>📍</span>
              <span>${d.latitude.toFixed(5)}, ${d.longitude.toFixed(5)}</span>
            </div>
            ${
              d.accuracy != null
                ? `<div class="pl-popup-row"><span>🎯</span><span>Precisão: ${Math.round(d.accuracy)} m</span></div>`
                : ""
            }
            ${
              d.battery != null
                ? `<div class="pl-popup-row"><span>🔋</span><span>Bateria: ${Math.round(d.battery)}%</span></div>`
                : ""
            }
          </div>
        </div>
      `;

      const existing = markersRef.current.get(d.device_id);
      if (existing) {
        existing.setIcon(buildMarkerIcon(d.person_name, online));
        existing.setPopupContent(popupHtml);
      } else {
        const marker = L.marker([d.latitude, d.longitude], {
          icon: buildMarkerIcon(d.person_name, online),
        })
          .bindPopup(popupHtml, { closeButton: true })
          .addTo(map);
        markersRef.current.set(d.device_id, marker);
      }

      posicoes.push([d.latitude, d.longitude]);
    });

    // remove dispositivos que sumiram da resposta
    markersRef.current.forEach((marker, deviceId) => {
      if (!seen.has(deviceId)) {
        map.removeLayer(marker);
        markersRef.current.delete(deviceId);
      }
    });

    // centraliza apenas na primeira carga com dados
    if (!centralizadoRef.current && posicoes.length) {
      map.setView(
        [mediana(posicoes.map((p) => p[0])), mediana(posicoes.map((p) => p[1]))],
        ZOOM_INICIAL,
      );
      centralizadoRef.current = true;
    }

    // Ordem fixa: a da lista muda a cada posição que chega.
    noMapaRef.current = devices
      .filter((d) => seen.has(d.device_id))
      .sort((a, b) => a.id - b.id);
    posicionar();
  }, [devices, estaOculto, posicionar]);

  return (
    <>
      <NavBar className="z-[1001]" user={user} />

      <style>{`
        .leaflet-marker-icon.pl-marker-wrapper {
          transition: transform 0.6s ease-out;
        }
        .pl-marker-wrapper {
          background: transparent !important;
          border: none !important;
        }
        .pl-marker {
          position: relative;
          width: 28px;
          height: 28px;
          display: flex;
          flex-direction: column;
          align-items: center;
          pointer-events: auto;
        }
        .pl-avatar {
          position: relative;
          width: 28px;
          height: 28px;
          flex-shrink: 0;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #fff;
          font-weight: 700;
          font-size: 14px;
          font-family: system-ui, sans-serif;
          z-index: 2;
          transition: transform 0.15s ease;
        }
        .pl-marker:hover .pl-avatar {
          transform: scale(1.1);
        }
        .pl-name {
          position: absolute;
          top: -26px;
          background: rgba(17,24,39,0.92);
          color: #fff;
          font-size: 11px;
          font-weight: 600;
          font-family: system-ui, sans-serif;
          padding: 3px 8px;
          border-radius: 6px;
          white-space: nowrap;
          box-shadow: 0 2px 4px rgba(0,0,0,0.2);
          pointer-events: none;
        }
        .pl-name::after {
          content: '';
          position: absolute;
          bottom: -4px;
          left: 50%;
          transform: translateX(-50%);
          border-width: 4px 4px 0 4px;
          border-style: solid;
          border-color: rgba(17,24,39,0.92) transparent transparent transparent;
        }
        .pl-pulse {
          position: absolute;
          top: 0;
          width: 28px;
          height: 28px;
          border-radius: 50%;
          opacity: 0.6;
          animation: pl-pulse 2s ease-out infinite;
          z-index: 1;
        }
        @keyframes pl-pulse {
          0%   { transform: scale(1);   opacity: 0.5; }
          100% { transform: scale(2.2); opacity: 0;   }
        }

        .leaflet-popup-content-wrapper {
          border-radius: 10px !important;
          padding: 0 !important;
          box-shadow: 0 6px 20px rgba(0,0,0,0.18) !important;
        }
        .leaflet-popup-content {
          margin: 0 !important;
          width: auto !important;
          min-width: 240px;
        }
        .pl-popup {
          font-family: system-ui, sans-serif;
          padding: 12px 14px;
        }
        .pl-popup-head {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-bottom: 8px;
          padding-bottom: 8px;
          border-bottom: 1px solid #e5e7eb;
        }
        .pl-popup-avatar {
          width: 38px;
          height: 38px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          color: #fff;
          font-weight: 700;
          font-size: 14px;
          flex-shrink: 0;
        }
        .pl-popup-heading {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }
        .pl-popup-heading strong {
          font-size: 15px;
          color: #111;
        }
        .pl-popup-status {
          font-size: 12px;
          font-weight: 500;
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .pl-popup-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          display: inline-block;
        }
        .pl-popup-body {
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .pl-popup-row {
          font-size: 12px;
          color: #444;
          display: flex;
          gap: 6px;
          align-items: center;
        }
      `}</style>

      <div className="absolute top-0 left-0 w-full h-full z-0">
        <div
          ref={mapContainerRef}
          style={{ height: "100%", width: "100%" }}
        />
      </div>

      {/* Painel lateral: uma linha por celular (as coordenadas ficam no balão do mapa) */}
      <div className="absolute top-20 right-4 z-[1000] bg-white rounded-lg shadow-lg w-52 max-h-[85vh] overflow-y-auto text-xs">
        <div className="px-2.5 py-2 border-b">
          <h1 className="text-[13px] font-bold">Rastreamento de Celulares</h1>
          <p className="text-[10.5px] text-gray-500">
            {loading
              ? "Atualizando..."
              : `Atualiza a cada ${Math.round(REFRESH_INTERVAL_MS / 1000)}s`}
          </p>
          {error && <p className="text-[11px] text-red-500">{error}</p>}
        </div>

        <div className="flex items-center justify-between px-2.5 pt-1.5 pb-1">
          <h2 className="text-[11px] font-semibold">
            Funcionários ({devices.filter((d) => !estaOculto(d)).length}/{devices.length})
          </h2>
          {devices.some(estaOculto) && (
            <button onClick={showAll} className="text-[10.5px] text-blue-600 hover:underline">
              Mostrar todos
            </button>
          )}
        </div>
        {devices.length === 0 && (
          <p className="px-2.5 pb-2 text-[11px] text-gray-500">
            Nenhum funcionário registrado ainda. O registro é feito
            automaticamente quando o aplicativo envia a primeira posição.
          </p>
        )}
        <ul className="divide-y divide-gray-100 pb-1">
          {devices.map((d) => {
            const isHidden = estaOculto(d);
            const online = isOnline(d.last_position_at);
            const semPosicao = d.latitude == null || d.longitude == null;
            return (
              <li
                key={d.id}
                className={`flex items-center gap-1.5 pl-2.5 pr-1.5 h-6 ${isHidden ? "bg-gray-50 opacity-60" : ""}`}
              >
                <span
                  title={online ? "Online" : "Offline"}
                  className={`w-2 h-2 rounded-full shrink-0 ${online ? "bg-green-500" : "bg-gray-400"}`}
                />
                <span className="sr-only">{online ? "Online" : "Offline"}</span>
                <strong
                  title={d.person_name}
                  className={`flex-1 min-w-0 truncate font-semibold ${isHidden ? "line-through" : ""}`}
                >
                  {d.person_name}
                </strong>
                <span
                  title={`${minutesSince(d.last_position_at)}${semPosicao ? ", sem localização" : ""}`}
                  className="shrink-0 text-[10.5px] text-gray-500"
                >
                  {tempoCurto(d.last_position_at)}
                </span>
                <button
                  onClick={() => alternarOculto(d)}
                  title={isHidden ? "Mostrar no mapa" : "Ocultar do mapa"}
                  className={`shrink-0 text-[13px] leading-none p-0.5 rounded hover:bg-gray-100 ${
                    isHidden ? "text-gray-400" : "text-gray-700"
                  }`}
                >
                  {isHidden ? "\u{1F648}" : "\u{1F441}"}
                </button>
                {podeRemover && (
                  <button
                    type="button"
                    onClick={() => remover(d)}
                    disabled={removendo !== null}
                    title="Remover do rastreamento"
                    aria-label={`Remover o celular de ${d.person_name}`}
                    className="shrink-0 text-[10px] leading-none p-1 rounded text-red-600 hover:bg-red-50 disabled:opacity-50"
                  >
                    <FaTrash aria-hidden />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}
