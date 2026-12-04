import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AppState } from "react-native";
import { ActionButton } from "@/components/action-button";
import {
  DetailRow,
  Notice,
  ScreenHeading,
  Section,
} from "@/components/product-ui";
import { Screen } from "@/components/screen";
import { useAuth } from "@/features/auth/auth-context";
import type { LaundryDetails } from "./laundry.types";
import { createLaundryDetailsRefresh } from "./laundry-details-refresh";

export default function MyLaundryScreen() {
  const { profile, request } = useAuth();
  const owners =
    profile?.memberships.filter((member) => member.role === "OWNER") ?? [];
  const [selected, setSelected] = useState(owners[0]?.laundryId ?? "");
  const [laundry, setLaundry] = useState<LaundryDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const refresh = useRef<ReturnType<typeof createLaundryDetailsRefresh> | null>(
    null,
  );
  useFocusEffect(
    useCallback(() => {
      if (!selected) return;
      const updates = createLaundryDetailsRefresh({
        fetchDetails: () => request<LaundryDetails>(`/laundries/${selected}`),
        onDetails: setLaundry,
        onError: setError,
        onRefreshing: setLoading,
      });
      refresh.current = updates;
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") updates.resume();
        else updates.pause();
      });
      if (
        AppState.currentState !== "background" &&
        AppState.currentState !== "inactive"
      )
        updates.resume();
      return () => {
        subscription.remove();
        updates.stop();
        refresh.current = null;
      };
    }, [selected, request]),
  );
  if (!owners.length) return <Redirect href="/" />;
  return (
    <Screen
      title="Mi lavandería"
      refreshing={loading}
      onRefresh={() => {
        void refresh.current?.refresh();
      }}
    >
      <ScreenHeading
        title="Tu espacio como propietario"
        description="Tu lavandería ya está registrada. Desde aquí puedes consultar sus datos y administrar tu equipo."
        icon="laundry"
      />
      {owners.length > 1 && (
        <Section title="Selecciona tu lavandería">
          {owners.map((owner) => (
            <ActionButton
              key={owner.laundryId}
              label={owner.laundryName}
              variant={selected === owner.laundryId ? "outlined" : "text"}
              onPress={() => {
                if (selected === owner.laundryId) return;
                refresh.current?.stop();
                setLaundry(null);
                setLoading(true);
                setError("");
                setSelected(owner.laundryId);
              }}
            />
          ))}
        </Section>
      )}
      {!!error && <Notice tone="danger" message={error} />}
      {loading && !laundry && <Notice message="Consultando tu lavandería…" />}
      {laundry && (
        <Section title={laundry.name}>
          <DetailRow label="Tu rol" value="Propietario" />
          <DetailRow
            label="Estado operativo"
            value={
              {
                PENDING: "Pendiente de activación",
                ACTIVE: "Activa",
                SUSPENDED: "Suspendida",
              }[laundry.status]
            }
          />
          <Notice
            tone={laundry.status === "SUSPENDED" ? "danger" : undefined}
            message={
              laundry.status === "PENDING"
                ? "La administración debe activar tu lavandería antes de que pueda recibir pedidos nuevos. Puedes consultar sus datos y administrar tu equipo."
                : laundry.status === "SUSPENDED"
                  ? "Tu lavandería no puede recibir pedidos nuevos. Conservas el acceso de consulta y la gestión de tu equipo. Contacta a la administración para revisar la suspensión."
                  : "Tu lavandería está habilitada para recibir pedidos nuevos cuando esa funcionalidad esté disponible."
            }
          />
          <DetailRow label="Ciudad" value="Bogotá" />
          <DetailRow
            label="Dirección"
            value={laundry.address ?? "No registrada"}
          />
          {!!laundry.addressComplement && (
            <DetailRow label="Complemento" value={laundry.addressComplement} />
          )}
          <DetailRow
            label="Teléfono de contacto"
            value={laundry.contactPhone ?? "No registrado"}
          />
          <Notice message="La cuenta es exclusivamente de trabajo. La consulta de servicios y los pedidos estarán disponibles en una próxima etapa." />
        </Section>
      )}
      {!!error && (
        <ActionButton
          label="Volver a intentar"
          disabled={loading}
          onPress={() => {
            void refresh.current?.refresh();
          }}
        />
      )}
      <ActionButton
        label="Administrar mi equipo"
        onPress={() => router.push("/equipo")}
      />
    </Screen>
  );
}
