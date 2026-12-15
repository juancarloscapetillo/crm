import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdminUser, handleApiError, jsonError } from "@/lib/api";
import { stageLabels } from "@/lib/labels";

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdminUser();
    const body = await req.json();
    const vendedorId: string = body.vendedorId;
    const lossReason: string = body.lossReason?.trim();
    if (!vendedorId) return jsonError("Selecciona un vendedor");
    if (!lossReason) return jsonError("Indica un motivo de pérdida");

    const vendedor = await prisma.user.findUnique({ where: { id: vendedorId } });
    if (!vendedor) return jsonError("Vendedor no encontrado", 404);

    const prospects = await prisma.prospect.findMany({
      where: { assignedUserId: vendedorId, stage: { notIn: ["GANADO", "PERDIDO"] } },
      select: { id: true, name: true, stage: true },
    });

    const now = new Date();
    for (const p of prospects) {
      await prisma.prospect.update({
        where: { id: p.id },
        data: {
          stage: "PERDIDO",
          stageEnteredAt: now,
          lossReason,
          lastActivityAt: now,
          activities: {
            create: {
              type: "CAMBIO_ETAPA",
              fromValue: stageLabels[p.stage],
              toValue: stageLabels.PERDIDO,
              content: `Etapa cambiada de ${stageLabels[p.stage]} a ${stageLabels.PERDIDO}`,
              userId: admin.id,
            },
          },
        },
      });
    }

    return NextResponse.json({
      summary: {
        vendedorName: vendedor.name,
        lossReason,
        closed: prospects.map((p) => ({ id: p.id, name: p.name, previousStage: stageLabels[p.stage] })),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
