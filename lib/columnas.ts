export const campos = {
  numero: "Número", comprador: "Nombre del comprador", referente: "Referente de Rotary",
  fecha: "Fecha", hora: "Hora", estado: "Estado", medio: "Medio de pago",
  telefono: "Teléfono", compra: "Números del grupo", comprobante: "Comprobante adjunto",
  rendido: "Efectivo rendido", original: "Referente original", id: "ID de operación",
};
export type Campo = keyof typeof campos;
export const claves = Object.keys(campos) as Campo[];
export const iniciales = claves.slice(0, 5);
export const alcances = ["Ventas confirmadas", "Pedidos activos", "Historial completo"] as const;

export function seleccion(params: URLSearchParams) {
  const alcance = Number(params.get("alcance"));
  if (![0, 1, 2].includes(alcance)) throw new Error("Alcance inválido");
  const elegidas = params.has("campo") ? params.getAll("campo") : iniciales;
  const columnas = claves.filter(c => c === "numero" || (c === "estado" && alcance !== 0) || elegidas.includes(c));
  const extras = params.getAll("extra").map(s => s.trim()).filter(Boolean);
  const nombres = [...columnas.map(c => campos[c]), ...extras].map(s => s.toLowerCase());
  if (extras.length > 3 || extras.some(s => s.length > 32) || new Set(nombres).size !== nombres.length)
    throw new Error("Usá nombres de columna diferentes.");
  return { alcance, columnas, extras, porNumero: params.get("orden") === "numero" };
}
