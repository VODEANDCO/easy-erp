import type { AnalysisProductRow } from "../calc.ts";

let seq = 0;

/** 테스트용 상품 행 (실제 DB 데이터 아님) */
export function row(partial: Partial<AnalysisProductRow> & { stock: number; safety: number }): AnalysisProductRow {
  seq += 1;
  const { stock, safety, ...rest } = partial;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    name: `테스트 상품 ${seq}`,
    category: "식품",
    status: "active",
    stock_quantity: stock,
    safety_stock: safety,
    ...rest,
  };
}
