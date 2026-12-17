import { socioActual } from "@/lib/sesion";
import { listarOperaciones, vendedoresPublicos, type Operacion } from "@/lib/rifa";
import { gruposVendedores } from "@/lib/grupos";
import { campos, seleccion, type Campo } from "@/lib/columnas";
import { excel, type Columna } from "@/lib/xlsx";

const horaLocal = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Argentina/Mendoza", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function local(fecha: Date) {
  const p = Object.fromEntries(horaLocal.formatToParts(fecha).map(({ type, value }) => [type, value]));
  return {
    fecha: Date.UTC(+p.year, +p.month - 1, +p.day) / 86400000 + 25569,
    hora: (+p.hour * 3600 + +p.minute * 60 + +p.second) / 86400,
    sello: `${p.year}-${p.month}-${p.day}_${p.hour}${p.minute}${p.second}`,
  };
}

const estados = {
  confirmada: "Vendido", pendiente: "Por verificar", reservada: "Reservado",
  liberada: "Liberado", vencida: "Vencido",
};

function valores(o: Operacion, referente: string): Record<Campo, string | number> {
  const { fecha, hora } = local(o.creado_en);
  return {
    numero: o.numero, comprador: o.comprador_nombre, referente, fecha, hora,
    estado: estados[o.estado], medio: o.medio === "efectivo" ? "Efectivo" : "Transferencia",
    telefono: o.comprador_telefono, compra: o.compra.join(", "),
    comprobante: o.tiene_comprobante ? "Sí" : "No",
    rendido: o.medio === "efectivo" && o.estado === "confirmada" ? (o.rendido ? "Sí" : "No") : "",
    original: o.vendedor_nombre || "Sin asignar", id: o.id,
  };
}

export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!(await socioActual())) return new Response(null, { status: 401, headers });
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))
    return new Response(null, { status: 415, headers });
  let opciones;
  try {
    opciones = seleccion(new URLSearchParams(await request.text()));
  } catch {
    return new Response(null, { status: 400, headers });
  }
  const { alcance, columnas, extras, porNumero } = opciones;
  const [operaciones, socios] = await Promise.all([listarOperaciones(), vendedoresPublicos()]);
  const nombres = new Map(socios.map(s => [s.id, s.nombre]));
  for (const o of operaciones) {
    if (o.vendedor_id !== null && o.vendedor_nombre) nombres.set(o.vendedor_id, o.vendedor_nombre);
  }
  const grupos = gruposVendedores(new Set(nombres.keys()));
  const colores = new Map<number | null, number>();
  const filas = operaciones.filter(o => !o.prueba && (alcance === 2 || o.estado === "confirmada" ||
    (alcance === 1 && (o.estado === "reservada" || o.estado === "pendiente"))))
    .map(o => {
      const id = o.vendedor_id === null ? null : grupos.get(o.vendedor_id) ?? o.vendedor_id;
      const referente = (id !== null && nombres.get(id)) || "Sin asignar";
      return { o, id, referente };
    })
    .sort((a,b) => (porNumero ? 0 : a.referente.localeCompare(b.referente, "es")) ||
      a.o.numero - b.o.numero || b.o.id - a.o.id)
    .map(({o, id, referente}) => {
      if (!colores.has(id)) colores.set(id, colores.size);
      const datos = valores(o, referente);
      return { valores: [...columnas.map(c => datos[c]), ...extras.map(() => "")], color: colores.get(id)! };
    });
  if (!filas.length) return new Response(null, { status: 204, headers });
  const titulos: Columna[] = columnas.map(c => ({
    titulo: campos[c], tipo: c === "fecha" || c === "hora" || c === "referente" ? c : undefined,
  }));
  const archivo = excel([...titulos, ...extras.map(titulo => ({ titulo }))], filas);
  return new Response(new Uint8Array(archivo), { headers: {
    ...headers,
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="Rotary-${["ventas","activos","historial"][alcance]}-${local(new Date()).sello}.xlsx"`,
  } });
}
