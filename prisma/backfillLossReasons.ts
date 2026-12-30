import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Before the "Motivo de pérdida" field was a fixed dropdown, it was free
// text. This maps the historical free-text values found in production to
// the current canonical options, preserving the original wording in an
// activity log entry. Safe to re-run — only touches values still present
// in the map below; once remapped, a prospect no longer matches any key.
const canonicalMap: Record<string, string> = {
  "No responden los asesores": "Nunca respondió",
  "Aún no están listos para usar su crédito infonavit, es la única forma en la que pueden adquirir": "Fuera de presupuesto",
  "Compró en Distrito Country": "Compró otro proyecto",
  "El cliente ya no le respondió": "Nunca respondió",
  "En stand by hasta nuevo aviso, la cliente quiere construir en un terreno que ya es suyo": "Otro",
  "Compró en otro desarrollo con un asesor distinto": "Compró otro proyecto",
  "La asesora comenta que se pone en contacto si al cliente le interesa continuar": "Postergó su búsqueda, no le urge",
  "El cliente está más sobre una casa": "El proyecto no fue de su agrado",
  "El cliente no tiene prisa": "Postergó su búsqueda, no le urge",
  "Solicita retomar en 6 meses": "Postergó su búsqueda, no le urge",
  "Indeciso por el momento": "Postergó su búsqueda, no le urge",
  "Pospusieron su búsqueda para fin de año": "Postergó su búsqueda, no le urge",
  "Dejó de responderle el cliente": "Nunca respondió",
  "Apartó Santé con otra Asesora (Jaz Kraken)": "Compró otro proyecto",
  "Dejó de responder": "Nunca respondió",
  "La clienta desestimó Baura porque quiere algo en ciudad": "El proyecto no fue de su agrado",
  "No le gustaron los accesos": "El proyecto no fue de su agrado",
  "Es referido pero no quiere su hermana pasar su número, que él nos busca en su momento en caso de querer avanzar":
    "Postergó su búsqueda, no le urge",
};

async function main() {
  const lost = await prisma.prospect.findMany({
    where: { stage: "PERDIDO" },
    select: { id: true, lossReason: true },
  });

  let updated = 0;
  for (const p of lost) {
    const original = p.lossReason;
    const canonical = original === null ? "Otro" : canonicalMap[original];
    if (!canonical || canonical === original) continue;

    await prisma.prospect.update({ where: { id: p.id }, data: { lossReason: canonical } });
    await prisma.activity.create({
      data: {
        prospectId: p.id,
        type: "ACTUALIZACION",
        content: original
          ? `Motivo de pérdida homologado al catálogo: "${original}" → "${canonical}"`
          : `Motivo de pérdida clasificado como "${canonical}" (no tenía motivo registrado)`,
        fromValue: original,
        toValue: canonical,
      },
    });
    updated++;
  }

  console.log(`Backfill de motivos de pérdida: ${updated}/${lost.length} prospectos actualizados.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
