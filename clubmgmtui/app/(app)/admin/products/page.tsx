"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Money } from "@/components/money";
import { CATEGORY_LABELS } from "@/components/product-grid";
import { RequireRole } from "@/components/require-role";
import { paiseToText, RupeeInput } from "@/components/rupee-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { PageSpinner } from "@/components/ui/spinner";
import { Table, TBody, Td, Th, THead, Tr } from "@/components/ui/table";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { useProducts } from "@/lib/queries";
import type { Product, ProductCategory } from "@/lib/types";

function ProductDialog({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(product?.name ?? "");
  const [category, setCategory] = useState<ProductCategory>(product?.category ?? "cold_drink");
  const [unit, setUnit] = useState(product?.unitLabel ?? "pc");
  const [sell, setSell] = useState(product ? paiseToText(product.sellingPricePaise) : "");
  const [sellPaise, setSellPaise] = useState<number | null>(product?.sellingPricePaise ?? null);
  const [cost, setCost] = useState(
    product?.costPricePaise != null ? paiseToText(product.costPricePaise) : "",
  );
  const [costPaise, setCostPaise] = useState<number | null>(product?.costPricePaise ?? null);
  const [active, setActive] = useState(product?.isActive ?? true);
  const [trackStock, setTrackStock] = useState(product?.trackStock ?? true);
  const [unitsPerBox, setUnitsPerBox] = useState(String(product?.unitsPerBox ?? 1));
  const [lowLevel, setLowLevel] = useState(String(product?.lowStockLevel ?? 0));
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: name.trim(),
        category,
        unitLabel: unit.trim() || "pc",
        sellingPricePaise: sellPaise,
        costPricePaise: cost.trim() ? costPaise : null,
        trackStock,
        unitsPerBox: Math.max(1, Number(unitsPerBox) || 1),
        lowStockLevel: Number(lowLevel) || 0,
      };
      return product
        ? api(`/products/${product.id}`, { method: "PATCH", body: { ...body, isActive: active } })
        : api("/products", { method: "POST", body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["products"] });
      toast.success("Saved. Items already added keep their old price.");
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={product ? `Edit ${product.name}` : "Add product"}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Name" htmlFor="p-name">
            <Input
              id="p-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              required
            />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Category" htmlFor="p-cat">
              <Select
                id="p-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value as ProductCategory)}
              >
                {(Object.keys(CATEGORY_LABELS) as ProductCategory[]).map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Unit" htmlFor="p-unit">
              <Input
                id="p-unit"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                maxLength={20}
                placeholder="bottle, can, pc"
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Selling price" htmlFor="p-sell">
              <RupeeInput
                id="p-sell"
                value={sell}
                onChange={(t, p) => (setSell(t), setSellPaise(p))}
                required
              />
            </Field>
            <Field label="Cost price" htmlFor="p-cost" hint="Admins only">
              <RupeeInput
                id="p-cost"
                value={cost}
                onChange={(t, p) => (setCost(t), setCostPaise(p))}
              />
            </Field>
          </div>
          <label className="flex min-h-11 items-center justify-between rounded-md border px-3 text-sm font-medium">
            <span>
              Track stock
              <span className="block text-xs font-normal text-muted-foreground">
                Off for things with no shelf count
              </span>
            </span>
            <input
              type="checkbox"
              className="size-5 accent-[var(--primary)]"
              checked={trackStock}
              onChange={(e) => setTrackStock(e.target.checked)}
            />
          </label>
          {trackStock && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Units per box" htmlFor="p-box" hint="1 if bought singly">
                <Input
                  id="p-box"
                  inputMode="numeric"
                  value={unitsPerBox}
                  onChange={(e) => setUnitsPerBox(e.target.value.replace(/\D/g, ""))}
                />
              </Field>
              <Field label="Low-stock level" htmlFor="p-low" hint="Warn at or below">
                <Input
                  id="p-low"
                  inputMode="numeric"
                  value={lowLevel}
                  onChange={(e) => setLowLevel(e.target.value.replace(/\D/g, ""))}
                />
              </Field>
            </div>
          )}
          {product && (
            <label className="flex min-h-11 items-center justify-between rounded-md border px-3 text-sm font-medium">
              On sale
              <input
                type="checkbox"
                className="size-5 accent-[var(--primary)]"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
            </label>
          )}
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button
            type="submit"
            loading={save.isPending}
            disabled={
              !name.trim() || sellPaise === null || (cost.trim() !== "" && costPaise === null)
            }
          >
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ProductsScreen() {
  const { data, isPending, error } = useProducts(true);
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  return (
    <>
      <PageHeader
        title="Products"
        text="Price list. Stock tracking arrives in the next phase."
        action={
          <Button onClick={() => setEditing("new")}>
            <Plus /> Add product
          </Button>
        }
      />
      {isPending ? (
        <PageSpinner />
      ) : error ? (
        <p className="text-destructive">{errorText(error)}</p>
      ) : (
        <Table>
          <THead>
            <Tr>
              <Th>Product</Th>
              <Th className="text-right">Price</Th>
              <Th className="hidden text-right sm:table-cell">Cost</Th>
              <Th className="text-right">
                <span className="sr-only">Actions</span>
              </Th>
            </Tr>
          </THead>
          <TBody>
            {data.map((p) => (
              <Tr key={p.id} className={p.isActive ? undefined : "opacity-60"}>
                <Td>
                  <p className="font-medium">{p.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {CATEGORY_LABELS[p.category]} · {p.unitLabel}
                    {!p.isActive && (
                      <Badge variant="muted" className="ml-2">
                        Not on sale
                      </Badge>
                    )}
                  </p>
                </Td>
                <Td className="text-right font-semibold">
                  <Money paise={p.sellingPricePaise} />
                </Td>
                <Td className="hidden text-right text-muted-foreground sm:table-cell">
                  <Money paise={p.costPricePaise} />
                </Td>
                <Td className="text-right">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Edit ${p.name}`}
                    onClick={() => setEditing(p)}
                  >
                    <Pencil />
                  </Button>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
      {editing && (
        <ProductDialog
          product={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

export default function ProductsPage() {
  return (
    <RequireRole roles={["admin"]}>
      <ProductsScreen />
    </RequireRole>
  );
}
