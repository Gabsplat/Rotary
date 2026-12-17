"use client";

import { useRef, useState } from "react";
import { Check, Download, FileSpreadsheet, Loader2, Plus, X } from "lucide-react";
import { alcances, campos, claves, iniciales, seleccion, type Campo } from "@/lib/columnas";

const ejemplo: Record<Campo, string[]> = {
  numero: ["7", "42", "18"], comprador: ["Laura Méndez", "Bruno Ruiz", "Clara Gil"],
  referente: ["Ana Díaz", "Ana Díaz", "Leo Vega"], fecha: ["05/11/2026", "06/11/2026", "07/11/2026"],
  hora: ["17:20:15", "09:40:06", "18:31:02"], estado: ["Vendido", "Vendido", "Vendido"],
  medio: ["Efectivo", "Transferencia", "Efectivo"], telefono: ["+54 …", "+54 …", "+54 …"],
  compra: ["7", "42, 51", "18"], comprobante: ["No", "Sí", "No"], rendido: ["Sí", "", "No"],
  original: ["Ana Díaz", "Ana Díaz", "Leo Vega"], id: ["112", "134", "158"],
};
const etiqueta = "text-xs font-bold uppercase tracking-[.14em] text-ink/65";
const control = "mt-2 w-full rounded-xl border border-ink/15 bg-white px-3 py-2.5 text-sm font-semibold text-ink";

export default function ExportarExcel() {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [alcance, cambiarAlcance] = useState(0);
  const [orden, ordenar] = useState("referente");
  const [elegidas, elegir] = useState(iniciales);
  const [extras, editar] = useState<string[]>([]);
  const [ocupado, ocupar] = useState(false);
  const [error, avisar] = useState("");
  const obligatoria = (c: Campo) => c === "numero" || (alcance !== 0 && c === "estado");
  const visibles = claves.filter(c => obligatoria(c) || elegidas.includes(c));

  const muestra = orden === "numero" ? [0, 2, 1] : [0, 1, 2];
  const cantidad = visibles.length + extras.length;
  function valorEjemplo(c: Campo, i: number) {
    if (c === "estado" && i === 1 && alcance > 0) return "Por verificar";
    if (c === "estado" && i === 2 && alcance === 2) return "Vencido";
    if (c === "rendido" && i === 2 && alcance === 2) return "";
    if (c === "medio" && i === 2 && alcance === 2) return "Transferencia";
    return ejemplo[c][i];
  }

  async function descargar() {
    const params = new URLSearchParams({ alcance: String(alcance), orden });
    visibles.forEach(c => params.append("campo", c));
    extras.forEach(t => params.append("extra", t));
    avisar("");
    try {
      seleccion(params);
    } catch {
      avisar("Usá nombres diferentes para las columnas.");
      return;
    }
    ocupar(true);
    try {
      const res = await fetch("/panel/exportar", { method: "POST", body: params, cache: "no-store" });
      if (res.status === 401) return avisar("Tu sesión venció. Volvé a ingresar al panel.");
      if (res.status === 204) return avisar("No hay pedidos para esta selección. Se excluyen las pruebas.");
      if (!res.ok || !res.headers.get("content-type")?.includes("spreadsheetml")) throw new Error();
      const enlace = document.createElement("a");
      enlace.href = URL.createObjectURL(await res.blob());
      enlace.download = res.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] || "Rotary.xlsx";
      enlace.click();
      setTimeout(() => URL.revokeObjectURL(enlace.href), 30000);
      dialogo.current?.close();
    } catch {
      avisar("No se pudo descargar el Excel. Volvé a intentarlo.");
    } finally {
      ocupar(false);
    }
  }

  return (
    <>
      <button onClick={() => { avisar(""); dialogo.current?.showModal(); }}
        className="group flex items-center gap-3 rounded-full bg-blue-rotary py-2 pl-2 pr-5 text-sm font-bold text-white shadow-md transition hover:bg-ink">
        <span className="rounded-full bg-gold-rotary p-2 text-ink transition group-hover:-rotate-6"><FileSpreadsheet size={19} /></span>
        Exportar Excel
      </button>
      <dialog ref={dialogo} aria-labelledby="titulo-excel"
        className="m-auto max-h-[92dvh] w-[94vw] max-w-3xl rounded-[1.6rem] bg-white p-0 text-ink shadow-2xl backdrop:bg-ink/60 backdrop:backdrop-blur-sm">
        <div className="flex max-h-[92dvh] flex-col">
          <header className="flex shrink-0 items-start justify-between gap-3 bg-gradient-to-br from-ink to-blue-rotary px-5 py-5 text-white sm:px-8">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.18em] text-gold-rotary">
                <FileSpreadsheet size={16} /> Rotary Mendoza Sur
              </div>
              <h2 id="titulo-excel" className="mt-2 font-display text-3xl">Armá tu Excel</h2>
              <p className="mt-1 text-sm text-white/85">Los datos se actualizan al descargar. Se excluyen los pedidos de prueba.</p>
            </div>
            <button onClick={() => dialogo.current?.close()} aria-label="Cerrar" className="rounded-full bg-white/10 p-2 hover:bg-white/25"><X size={19} /></button>
          </header>
          <div className="min-h-0 space-y-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-8">
            <div className="grid gap-3 sm:grid-cols-2">
              <label><span className={etiqueta}>Incluir</span>
                <select className={control} value={alcance} onChange={e => cambiarAlcance(Number(e.target.value))}>
                  {alcances.map((a,i) => <option key={a} value={i}>{a}</option>)}
                </select>
              </label>
              <label><span className={etiqueta}>Ordenar por</span>
                <select className={control} value={orden} onChange={e => ordenar(e.target.value)}>
                  <option value="referente">Referente y número</option><option value="numero">Número</option>
                </select>
              </label>
            </div>
            {alcance !== 0 && <p className="rounded-xl bg-gold-rotary/15 p-3 text-sm">
              {alcance === 1 ? "Incluye vendidos, reservados y pagos por verificar." :
                "Incluye vencidos y liberados. Un mismo número puede aparecer en varios pedidos."} Se agrega la columna Estado.
            </p>}
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h3 className={etiqueta}>Columnas</h3>
                <button className="text-xs font-bold text-blue-rotary hover:underline"
                  onClick={() => { elegir(iniciales); editar([]); ordenar("referente"); cambiarAlcance(0); avisar(""); }}>Restablecer</button>
              </div>
              <div className="flex flex-wrap gap-2">
                {claves.map(c => {
                  const activa = visibles.includes(c);
                  return <button key={c} aria-pressed={activa} disabled={obligatoria(c)}
                    onClick={() => elegir(activa ? elegidas.filter(x => x !== c) : [...elegidas,c])}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold transition ${activa ?
                      "border-blue-rotary bg-blue-rotary text-white" : "border-ink/15 hover:border-blue-rotary hover:bg-blue-50"}`}>
                    {activa ? <Check size={14}/> : <Plus size={14}/>}{campos[c]}
                  </button>;
                })}
              </div>
              <p className="mt-3 text-xs text-ink/70">Fecha y hora de creación del pedido en Mendoza.</p>
              {extras.map((nombre,i) => <div key={i} className="mt-2 flex items-center gap-2">
                <input className={control} value={nombre} maxLength={32} aria-label={`Columna adicional ${i+1}`}
                  placeholder="Ej. Observaciones" onChange={e => editar(extras.map((x,j) => i === j ? e.target.value : x))}/>
                <button aria-label={`Quitar columna ${i+1}`} className="mt-2 p-2" onClick={() => editar(extras.filter((_,j) => j !== i))}><X size={17}/></button>
              </div>)}
              {extras.length < 3 && <button className="mt-3 flex items-center gap-1 text-sm font-bold text-blue-rotary hover:underline"
                onClick={() => editar([...extras, ""])}><Plus size={16}/> Agregar columna en blanco</button>}
            </div>
            <div>
              <h3 className={etiqueta}>Vista previa · Datos de ejemplo</h3>
              <div className="mt-3 overflow-x-auto rounded-xl border border-ink/10">
                <table className="w-full whitespace-nowrap text-left text-xs">
                  <thead className="bg-ink text-white"><tr>
                    {[...visibles.map(c => campos[c]), ...extras].map((t,i) => <th key={i} className="px-3 py-2.5">{t || "Sin título"}</th>)}
                  </tr></thead>
                  <tbody>{muestra.map(i => <tr key={i} className="border-t border-ink/5">
                    {visibles.map(c => <td key={c} className={`px-3 py-2 ${c === "referente" ? i < 2 ? "bg-blue-100 font-bold" : "bg-amber-100 font-bold" : ""}`}>{valorEjemplo(c,i)}</td>)}
                    {extras.map((_,j) => <td key={j}/>)}
                  </tr>)}</tbody>
                </table>
              </div>
            </div>
          </div>
          <footer className="shrink-0 border-t border-ink/10 bg-slate-50 px-5 py-4 sm:px-8">
            {error && <p role="alert" className="mb-2 text-sm font-semibold text-red-800">{error}</p>}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-bold tabular-nums">{cantidad} {cantidad === 1 ? "columna" : "columnas"} · .xlsx</span>
              <button onClick={descargar} disabled={ocupado || extras.some(t => !t.trim())}
                className="flex items-center gap-2 rounded-full bg-gold-rotary px-6 py-3 text-sm font-bold transition hover:bg-amber-400 disabled:opacity-50">
                {ocupado ? <Loader2 size={18} className="animate-spin"/> : <Download size={18}/>}
                {ocupado ? "Preparando…" : "Descargar Excel"}
              </button>
            </div>
          </footer>
        </div>
      </dialog>
    </>
  );
}
