"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Download, Loader2, Truck, XCircle } from "lucide-react";
import { cancelOrder, getOrderById } from "@/services/orders";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCurrency } from "@/components/currency-context";
import { AccountShell } from "@/components/account/account-shell";
import { StatusBadge } from "@/components/status-badge";
import { Timeline } from "@/components/timeline";
import { SmartImage } from "@/components/smart-image";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/empty-state";

export function OrderDetail({ orderId }: { orderId: string }) {
  const { format } = useCurrency();
  const { data: order, isLoading } = useQuery({
    queryKey: ["order", orderId],
    queryFn: () => getOrderById(orderId),
  });
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  // Only the buyer, and only before payment (same rule as POST /api/orders/:id/cancel).
  const canCancel = !!order && !!user && order.buyerId === user.id && order.status === "placed";

  async function doCancel() {
    if (!user) return;
    setCancelling(true);
    try {
      await cancelOrder(orderId, user.id);
      toast.success("Order cancelled");
      setConfirmCancel(false);
      queryClient.invalidateQueries({ queryKey: ["order", orderId] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not cancel order");
    } finally {
      setCancelling(false);
    }
  }

  return (
    <AccountShell title={`Order ${orderId}`}>
      {isLoading ? null : !order ? (
        <EmptyState title="Order not found" />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
          <div className="space-y-4">
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <CardTitle>Items</CardTitle>
                <StatusBadge status={order.status} testId="order-status" />
              </CardHeader>
              <CardContent className="space-y-3">
                {order.items.map((item) => (
                  <div key={item.listingId} className="flex items-center gap-3">
                    <span className="relative h-16 w-12 shrink-0 overflow-hidden rounded-md border">
                      <SmartImage src={item.image} alt={item.title} fill className="object-cover" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{item.title}</p>
                      <p className="text-xs text-muted-foreground">×{item.qty}</p>
                    </div>
                    {item.kind === "digital" && item.downloadUrl && order.status !== "refunded" ? (
                      <a
                        href={item.downloadUrl}
                        download
                        className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline"
                      >
                        <Download className="h-4 w-4" /> Download
                      </a>
                    ) : (
                      <span className="text-sm font-semibold">{format(item.priceInr * item.qty)}</span>
                    )}
                  </div>
                ))}
                <div className="space-y-1 border-t pt-3 text-sm">
                  <div className="flex justify-between"><span>Subtotal</span><span>{format(order.subtotalInr)}</span></div>
                  <div className="flex justify-between"><span>Shipping</span><span>{format(order.shippingInr)}</span></div>
                  <div className="flex justify-between font-display text-base font-bold">
                    <span>Total</span><span className="text-primary">{format(order.totalInr)}</span>
                  </div>
                </div>
              </CardContent>
            </Card>

            {order.trackingNumber && (
              <Card>
                <CardContent className="flex items-center gap-3 p-4 text-sm">
                  <Truck className="h-5 w-5 text-sage-dark" />
                  <span>
                    Tracking number: <strong data-testid="tracking-number">{order.trackingNumber}</strong>
                  </span>
                </CardContent>
              </Card>
            )}

            {order.shippingAddress && (
              <Card>
                <CardHeader><CardTitle>Delivery address</CardTitle></CardHeader>
                <CardContent className="text-sm text-muted-foreground">
                  <p className="font-semibold text-foreground">{order.shippingAddress.fullName}</p>
                  <p>{order.shippingAddress.line1}{order.shippingAddress.line2 ? `, ${order.shippingAddress.line2}` : ""}</p>
                  <p>{order.shippingAddress.city}, {order.shippingAddress.state} {order.shippingAddress.postalCode}</p>
                  <p>{order.shippingAddress.country} · {order.shippingAddress.phone}</p>
                </CardContent>
              </Card>
            )}

            {canCancel && (
              <Button variant="outline" onClick={() => setConfirmCancel(true)} data-testid="cancel-order">
                <XCircle className="h-4 w-4" /> Cancel order
              </Button>
            )}

            <p className="text-xs text-muted-foreground">
              Something wrong? <Link className="text-primary underline" href="/contact">Contact the studio</Link>.
            </p>
          </div>

          <Card className="h-fit">
            <CardHeader><CardTitle>Order timeline</CardTitle></CardHeader>
            <CardContent>
              <Timeline events={order.timeline} />
            </CardContent>
          </Card>
        </div>
      )}
      <Dialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <DialogContent data-testid="cancel-order-dialog">
          <DialogHeader>
            <DialogTitle>Cancel this order?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            The order hasn't been paid yet, so nothing will be charged. This can't be undone.
          </p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmCancel(false)} data-testid="cancel-order-keep">
              Keep order
            </Button>
            <Button variant="destructive" onClick={doCancel} disabled={cancelling} data-testid="cancel-order-confirm">
              {cancelling && <Loader2 className="h-4 w-4 animate-spin" />} Cancel order
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AccountShell>
  );
}
