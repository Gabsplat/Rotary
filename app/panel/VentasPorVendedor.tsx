"use client";

import { useState } from "react";

type Vendedor = {
  id: number | null;
  nombre: string;
  vendidas: number;
  porVerificar: number;
};

const colores = [
  "#F7A81B", "#48BFF4", "#4478EA", "#FFDA79", "#0093CA",
  "#A3E2FF", "#6C93CB", "#DD8614", "#95B5FF", "#40A8AB",
];
const porcentaje = new Intl.NumberFormat("es-AR", {
  style: "percent",
  maximumFractionDigits: 1,
});

export default function VentasPorVendedor({ vendedores }: { vendedores: Vendedor[] }) {
  const [seleccion, seleccionar] = useState<Vendedor["id"] | undefined>();
  const activo = vendedores.find((v) => v.id === seleccion);
  const total = vendedores.reduce((suma, v) => suma + v.vendidas, 0);
  const conVentas = vendedores.filter((v) => v.vendidas > 0).length;
  function alternar(id: Vendedor["id"]) {
    seleccionar((actual) => actual === id ? undefined : id);
  }

  let inicio = 0;
  const filas = vendedores.map((v, i) => {
    const parte = total ? v.vendidas / total : 0;
    const color = v.vendidas ? colores[i % colores.length] : "#CBD5E1";
    const fila = { ...v, parte, inicio, color };
    inicio += parte;
    return fila;
  });

  return (
    <section
      aria-labelledby="ventas-vendedor"
      className="grid overflow-hidden rounded-3xl bg-white shadow-sm lg:grid-cols-[36%_1fr]"
    >
      <div className="flex flex-col items-center justify-center gap-4 bg-gradient-to-br from-blue-rotary to-ink px-5 py-6 text-center text-white sm:py-8">
        <h2 id="ventas-vendedor" className="font-display text-2xl tracking-tight sm:text-3xl">
          Ventas por vendedor
        </h2>
        <div className="relative aspect-square w-44 lg:w-60">
          <svg aria-hidden="true" className="h-full w-full -rotate-90" viewBox="0 0 120 120">
            <circle cx="60" cy="60" r="49" fill="none" stroke="white" strokeOpacity=".09" strokeWidth="15" />
            {filas.map(({ id, parte, inicio, color, nombre }) => {
              if (!parte) return null;
              const hueco = conVentas > 1 ? Math.min(0.45, parte * 20) : 0;
              return (
                <circle
                  key={id ?? "libre"}
                  cx="60" cy="60" r="49" pathLength="100" fill="none"
                  stroke={color}
                  strokeWidth={activo?.id === id ? 19 : 15}
                  strokeDasharray={`${parte * 100 - hueco} 100`}
                  strokeDashoffset={-inicio * 100}
                  opacity={activo && activo.id !== id ? 0.32 : 1}
                  className="cursor-pointer motion-safe:transition-all"
                  onClick={() => alternar(id)}
                >
                  <title>{`${nombre} (${porcentaje.format(parte)})`}</title>
                </circle>
              );
            })}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-display text-4xl tabular-nums lg:text-5xl">
              {activo?.vendidas ?? total}
            </span>
            <span className="mt-1 text-xs font-bold uppercase tracking-widest text-white/80">
              {activo && total ? porcentaje.format(activo.vendidas / total) : "Vendidos"}
            </span>
          </div>
        </div>
        <div aria-live="polite" className="max-w-full break-words text-sm font-semibold text-white/90">
          {activo ? (
            <button type="button" className="underline underline-offset-4" onClick={() => seleccionar(undefined)}>
              {activo.nombre} (ver total)
            </button>
          ) : total ? "Elegí un vendedor para ver su porcentaje" : "Sin ventas confirmadas"}
        </div>
      </div>
      <div className="min-w-0 px-3 py-4 sm:px-7 sm:py-6">
        <table aria-labelledby="ventas-vendedor" className="w-full table-fixed text-right text-xs tabular-nums sm:text-sm">
          <thead className="text-[10px] uppercase tracking-wide text-ink/70 sm:text-xs">
            <tr>
              <th scope="col" className="pb-2 pl-2 text-left">Vendedor</th>
              <th scope="col" className="w-[27%] pb-2 sm:w-[23%]">Vendidos</th>
              <th scope="col" className="w-[24%] pb-2 pr-1">Por verificar</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/10">
            {filas.map(({ id, nombre, vendidas, porVerificar, parte, color }) => (
              <tr key={id ?? "libre"} className={activo?.id === id ? "bg-blue-rotary/10" : "hover:bg-slate-50"}>
                <th scope="row" className="text-left">
                  <button
                    type="button"
                    aria-pressed={activo?.id === id}
                    className="flex w-full items-center gap-2 py-2.5 pl-2 text-left font-semibold [overflow-wrap:anywhere]"
                    onClick={() => alternar(id)}
                  >
                    <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                    {nombre}
                  </button>
                </th>
                <td className="font-bold">
                  <div className="flex items-center justify-end gap-3">
                    <div aria-hidden="true" className="hidden h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 sm:block">
                      <div className="h-full rounded-full" style={{ backgroundColor: color, width: `${parte * 100}%` }} />
                    </div>
                    <span className="min-w-6">{vendidas}</span>
                  </div>
                </td>
                <td className="pr-1">
                  <span className={porVerificar ? "rounded-full bg-gold-rotary/25 px-2 py-1 font-bold" : "text-ink/60"}>
                    {porVerificar}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!filas.length && <p className="py-4 text-sm text-ink/70">Todavía no hay vendedores.</p>}
      </div>
    </section>
  );
}
