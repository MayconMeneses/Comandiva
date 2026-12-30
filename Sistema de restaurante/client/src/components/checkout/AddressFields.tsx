import type { SavedAddress } from "@/lib/savedCustomer";
import { type ReactNode, useState } from "react";
import Field from "./Field";

type City = { city: string; state: string };

/** Endereço de entrega. A cidade já conhecida vira uma linha de texto, e o que é opcional só aparece se pedido. */
export default function AddressFields({ address, onChange, knownCities, onClear, children }: { address: SavedAddress; onChange: (address: SavedAddress) => void; knownCities: City[]; onClear?: () => void; children?: ReactNode }) {
  const [cityOpen, setCityOpen] = useState(false);
  const [extrasOpen, setExtrasOpen] = useState(false);
  const cityKnown = !cityOpen && address.state.length === 2 && address.city.trim().length >= 2 && knownCities.some(known => known.city === address.city && known.state === address.state);
  const showExtras = extrasOpen || Boolean(address.complement || address.reference);
  const set = (field: keyof SavedAddress, value: string) => onChange({ ...address, [field]: value });
  const setExtra = (field: "complement" | "reference", value: string) => { setExtrasOpen(true); set(field, value); };
  const setCity = (field: "city" | "state", value: string) => { setCityOpen(true); set(field, value); };
  return <div className="sf-fields">
    {onClear && <button type="button" className="sf-link sf-field-wide" onClick={onClear}>Entregar em outro endereço</button>}
    <Field id="street" label="Rua" wide required autoComplete="address-line1" value={address.street} onChange={event => set("street", event.target.value)} />
    <Field id="number" label="Número" required value={address.number} onChange={event => set("number", event.target.value)} />
    <Field id="neighborhood" label="Bairro" required value={address.neighborhood} onChange={event => set("neighborhood", event.target.value)} />
    {children && <div className="sf-field-wide">{children}</div>}
    {cityKnown ? <p className="sf-field-wide sf-city">{address.city}/{address.state}<button type="button" className="sf-link" onClick={() => setCityOpen(true)}>Mudar cidade</button></p> : <>
      <Field id="city" label="Cidade" required minLength={2} maxLength={120} value={address.city} onChange={event => setCity("city", event.target.value)} />
      <Field id="state" label="UF" required minLength={2} maxLength={2} autoCapitalize="characters" value={address.state} onChange={event => setCity("state", event.target.value.replace(/[^a-z]/gi, "").toUpperCase())} />
    </>}
    {showExtras ? <>
      <Field id="complement" label="Complemento" wide placeholder="Apto, bloco, casa…" value={address.complement} onChange={event => setExtra("complement", event.target.value)} />
      <Field id="reference" label="Ponto de referência" wide placeholder="Ex.: perto da praça" value={address.reference} onChange={event => setExtra("reference", event.target.value)} />
    </> : <button type="button" className="sf-link sf-field-wide" onClick={() => setExtrasOpen(true)}>Pôr complemento ou ponto de referência</button>}
  </div>;
}
