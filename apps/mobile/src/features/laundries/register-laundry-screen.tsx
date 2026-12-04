import { Checkbox, Host } from "@expo/ui";
import { Redirect, router } from "expo-router";
import { useRef, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { FormField } from "@/components/form-field";
import {
  DetailRow,
  Notice,
  ScreenHeading,
  Section,
} from "@/components/product-ui";
import { Screen } from "@/components/screen";
import { ThemedText as Text } from "@/components/themed-text";
import { useAuth } from "@/features/auth/auth-context";
import { useTheme } from "@/hooks/use-theme";

/** US-002.01: entering the form never converts the account; only explicit confirmation does. */
export default function RegisterLaundryScreen() {
  const auth = useAuth();
  const colors = useTheme();
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [complement, setComplement] = useState("");
  const [phone, setPhone] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  const isCustomer =
    auth.profile?.platformRole === "CUSTOMER" &&
    auth.profile.accountKind === "CUSTOMER";
  const nationalPhone = phone.replace(/[ ()-]/g, "").replace(/^\+57/, "");
  const valid =
    name.trim().length >= 2 &&
    address.trim().length >= 5 &&
    /^[1-9]\d{9}$/.test(nationalPhone);

  if (!isCustomer)
    return (
      <Redirect
        href={
          auth.profile?.memberships.some((member) => member.role === "OWNER")
            ? "/mi-lavanderia"
            : "/"
        }
      />
    );

  function review() {
    setError("");
    if (!valid) {
      setError(
        "Completa el nombre, la dirección y un teléfono colombiano de 10 dígitos.",
      );
      return;
    }
    setConfirmed(false);
    setReviewing(true);
  }

  async function register() {
    if (locked.current || !confirmed || !valid) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await auth.changeSession("/laundries", {
        name: name.trim(),
        address: address.trim(),
        addressComplement: complement.trim(),
        contactPhone: phone,
        confirmExclusiveWork: true,
      });
      // The authenticated profile drives the redirect after the new session is saved.
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "No pudimos registrar tu lavandería.",
      );
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return (
    <Screen title="Registrar mi lavandería">
      <ScreenHeading
        title={
          reviewing ? "Confirma tu registro" : "Tu lavandería empieza aquí"
        }
        description={
          reviewing
            ? "Revisa los datos y el cambio de tu cuenta antes de continuar."
            : "Incorpora tu establecimiento en Bogotá y administra tu equipo como propietario."
        }
        icon="laundry"
      />
      <Text type="small" themeColor="textSecondary">
        Paso {reviewing ? "2" : "1"} de 2
      </Text>
      {!reviewing ? (
        <Section title="Datos del establecimiento">
          <FormField
            label="Nombre comercial"
            value={name}
            onChangeText={setName}
            maxLength={120}
            autoCapitalize="words"
            editable={!busy}
          />
          <DetailRow label="Ciudad" value="Bogotá" />
          <FormField
            label="Dirección del establecimiento"
            value={address}
            onChangeText={setAddress}
            maxLength={200}
            autoCapitalize="words"
            editable={!busy}
            placeholder="Ej. Carrera 15 # 93-20"
          />
          <FormField
            label="Complemento de dirección (opcional)"
            value={complement}
            onChangeText={setComplement}
            maxLength={120}
            editable={!busy}
            placeholder="Local, piso o indicaciones de llegada"
          />
          <FormField
            label="Teléfono de contacto"
            value={phone}
            onChangeText={setPhone}
            maxLength={24}
            keyboardType="phone-pad"
            autoComplete="tel"
            editable={!busy}
            placeholder="Ej. 300 123 4567"
          />
          <Text type="small" themeColor="textSecondary">
            Ingresa 10 dígitos. También puedes incluir +57.
          </Text>
          <DetailRow
            label="Correo de tu cuenta"
            value={auth.profile!.email ?? "Sin correo disponible"}
          />
        </Section>
      ) : (
        <Section title="Tu establecimiento">
          <DetailRow label="Nombre comercial" value={name.trim()} />
          <DetailRow label="Ciudad" value="Bogotá" />
          <DetailRow label="Dirección" value={address.trim()} />
          {!!complement.trim() && (
            <DetailRow label="Complemento" value={complement.trim()} />
          )}
          <DetailRow label="Teléfono" value={`+57${nationalPhone}`} />
          <DetailRow
            label="Correo de tu cuenta"
            value={auth.profile!.email ?? "Sin correo disponible"}
          />
        </Section>
      )}
      <Notice
        tone="warning"
        message="Tu cuenta pasará a ser exclusivamente de trabajo y perderás las funciones de cliente. Esta decisión no se podrá deshacer."
      />
      {reviewing && (
        <Section title="Una decisión permanente">
          <Text>
            Conservarás tu correo, tus datos e historial. Serás propietario de
            esta lavandería y se cerrarán tus sesiones anteriores.
          </Text>
          <Host
            style={{ width: "100%" }}
            matchContents={{ vertical: true }}
            seedColor={colors.primary}
          >
            <Checkbox
              label="Acepto el cambio irreversible"
              value={confirmed}
              onValueChange={setConfirmed}
              disabled={busy}
            />
          </Host>
        </Section>
      )}
      {!!error && <Notice tone="danger" message={error} />}
      <ActionButton
        label={
          reviewing ? "Registrar y convertir mi cuenta" : "Revisar registro"
        }
        disabled={reviewing ? !confirmed || !valid : false}
        loading={busy}
        onPress={() => {
          if (reviewing) void register();
          else review();
        }}
      />
      <ActionButton
        label={reviewing ? "Volver al formulario" : "Volver sin registrar"}
        variant="text"
        disabled={busy}
        onPress={() => {
          if (reviewing) {
            setReviewing(false);
            setConfirmed(false);
            setError("");
          } else router.replace("/");
        }}
      />
    </Screen>
  );
}
