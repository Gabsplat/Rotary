import { deflateRawSync } from "node:zlib";

// Node 22 ofrece crc32, aunque el proyecto usa las declaraciones de Node 20.
const { crc32 } = require("node:zlib") as { crc32: (data: Buffer) => number };

// Paquete ZIP pequeño con rutas ASCII fijas. Nunca se usan nombres del usuario.
function paquete(archivos: Record<string, string>) {
  const partes: Buffer[] = [], indice: Buffer[] = [];
  let offset = 0;
  for (const [ruta, xml] of Object.entries(archivos)) {
    const nombre = Buffer.from(ruta);
    const datos = Buffer.from(xml);
    const comprimido = deflateRawSync(datos);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(33, 12);
    local.writeUInt32LE(crc32(datos), 14);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(datos.length, 22);
    local.writeUInt16LE(nombre.length, 26);
    const registro = Buffer.alloc(46);
    registro.writeUInt32LE(0x02014b50);
    registro.writeUInt16LE(20, 4);
    local.copy(registro, 6, 4);
    registro.writeUInt32LE(offset, 42);
    partes.push(local, nombre, comprimido);
    indice.push(registro, nombre);
    offset += local.length + nombre.length + comprimido.length;
  }
  const directorio = Buffer.concat(indice);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50);
  fin.writeUInt16LE(indice.length / 2, 8);
  fin.writeUInt16LE(indice.length / 2, 10);
  fin.writeUInt32LE(directorio.length, 12);
  fin.writeUInt32LE(offset, 16);
  return Buffer.concat([...partes, directorio, fin]);
}

const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
function relaciones(rutas: Record<string, string>) {
  return `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${Object.entries(rutas).map(([tipo, ruta], i) =>
    `<Relationship Id="rId${i + 1}" Type="${rel}/${tipo}" Target="${ruta}"/>`).join("")}</Relationships>`;
}
const colores = ["CFE5FF","FFE2A7","BFEDE5","E3D6FC","FFD1DC","DCEBAE","FFD4B7","C5ECFC","F7D3F8","D8E0EE"];
const fondos = ["17458F","F7F9FC", ...colores];
const estilo = (fontId: number, fillId: number, numFmtId = 0) =>
  `<xf fontId="${fontId}" fillId="${fillId}" numFmtId="${numFmtId}" borderId="0" xfId="0" applyFill="1" applyFont="1" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center" indent="1" horizontal="${numFmtId ? "right" : "left"}"/></xf>`;
const estilos = [
  estilo(0,0), estilo(1,2),
  ...[0,164,165].flatMap(fmt => [estilo(0,0,fmt),estilo(0,3,fmt)]),
  ...colores.map((_, i) => estilo(2,4+i)),
];
const styles = `<styleSheet xmlns="${ns}">
<numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="hh:mm:ss"/></numFmts>
<fonts count="3">${["0B1B3A","FFFFFF","0B1B3A"].map((c,i)=>`<font>${i ? "<b/>" : ""}<sz val="11"/><color rgb="FF${c}"/><name val="Calibri"/></font>`).join("")}</fonts>
<fills count="${fondos.length+2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fondos.map(c=>`<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`).join("")}</fills>
<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${estilos.length}">${estilos.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function texto(s: string) {
  return Array.from(s).filter(c => {
    const n = c.codePointAt(0)!;
    return n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0xd7ff) ||
      (n >= 0xe000 && n <= 0xfffd) || n >= 0x10000;
  }).join("")
    .replace(/_x([0-9a-f]{4})_/gi, "_x005F_x$1_")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

type Valor = string | number;
export type Columna = { titulo: string; tipo?: "fecha" | "hora" | "referente" };
export function excel(columnas: Columna[], filas: { valores: Valor[]; color: number }[]) {
  // El selector admite como máximo 16 columnas.
  const letra = (i: number) => String.fromCharCode(65 + i);
  const anchos = columnas.map(({titulo}, i) => filas.reduce((ancho, f) =>
    Math.min(60, Math.max(ancho, String(f.valores[i]).length + 5)), Math.max(16, titulo.length + 8)));
  function fila(valores: Valor[], n: number, color = 0) {
    const celdas = valores.map((v,i) => {
      const tipo = columnas[i].tipo;
      const s = n === 1 ? 1 : tipo === "referente" ? 8 + color % colores.length :
        (tipo === "fecha" ? 4 : tipo === "hora" ? 6 : i === 0 ? 0 : 2 + n % 2);
      const inicio = `<c r="${letra(i)}${n}" s="${s}"`;
      // Texto literal incluso si un nombre o teléfono comienza con =, + o -.
      return typeof v === "number" ? `${inicio}><v>${v}</v></c>` :
        `${inicio} t="inlineStr"><is><t xml:space="preserve">${texto(v)}</t></is></c>`;
    });
    return `<row r="${n}" ht="${n === 1 ? 30 : 22}" customHeight="1">${celdas.join("")}</row>`;
  }
  const hoja = `<worksheet xmlns="${ns}"><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${anchos.map((a,i)=>`<col min="${i+1}" max="${i+1}" width="${a}" customWidth="1"/>`).join("")}</cols>
<sheetData>${fila(columnas.map(c=>c.titulo),1)}${filas.map((f,i)=>fila(f.valores,i+2,f.color)).join("")}</sheetData>
<autoFilter ref="A1:${letra(columnas.length-1)}${filas.length+1}"/></worksheet>`;
  return paquete({
    "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${["workbook","styles","worksheets/sheet1"].map((p,i)=>`<Override PartName="/xl/${p}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${["sheet.main","styles","worksheet"][i]}+xml"/>`).join("")}</Types>`,
    "_rels/.rels": relaciones({officeDocument:"xl/workbook.xml"}),
    "xl/workbook.xml": `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="Rifa" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": relaciones({worksheet:"worksheets/sheet1.xml",styles:"styles.xml"}),
    "xl/styles.xml": styles,
    "xl/worksheets/sheet1.xml": hoja,
  });
}
