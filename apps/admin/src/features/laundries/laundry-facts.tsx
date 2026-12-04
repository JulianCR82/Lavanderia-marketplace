import type { LaundryDetails } from "./types";

export function LaundryFacts({ laundry }: { laundry: LaundryDetails }) {
  return (
    <section aria-labelledby="laundry-facts-title">
      <h3 id="laundry-facts-title">Datos del establecimiento</h3>
      <dl className="facts">
        <div>
          <dt>Dirección</dt>
          <dd>{laundry.address ?? "No registrado"}</dd>
        </div>
        {laundry.addressComplement && (
          <div>
            <dt>Complemento</dt>
            <dd>{laundry.addressComplement}</dd>
          </div>
        )}
        <div>
          <dt>Teléfono de contacto</dt>
          <dd>{laundry.contactPhone ?? "No registrado"}</dd>
        </div>
      </dl>
    </section>
  );
}
