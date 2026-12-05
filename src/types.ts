export type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'telefone' | 'aleatoria';
export type PixInfo = { pix_key: string | null; pix_key_type: PixKeyType | null; pix_holder: string | null };
export type Company = { id: string; name: string; owner_id: string } & Partial<PixInfo>;
export type Route = {
  id: string; company_id: string; name: string; van_plate: string | null;
  start_address: string | null; start_lat: number | null; start_lng: number | null;
  plan_ida: PlanStop[] | null; plan_volta: PlanStop[] | null;
  pix_key?: string | null; pix_key_type?: PixKeyType | null; pix_holder?: string | null;
};
export type PlanStop = { type: 'pickup'; student_id: string } | { type: 'school'; school_id: string };
export type School = { id: string; company_id: string; name: string; address: string | null; lat: number | null; lng: number | null; entry_time: string | null; exit_time: string | null };
export type Student = {
  id: string; company_id: string; route_id: string | null; name: string; grade: string | null;
  address: string | null; lat: number | null; lng: number | null; stop_order: number; school_id: string | null; monthly_fee: number | null;
};
export type Guardian = { id: string; student_id: string; email: string | null; name: string | null; phone: string | null; subscriber: boolean; cpf: string | null; payer: boolean };
export type Trip = {
  id: string; route_id: string; driver_id: string; driver_name: string | null; status: 'active' | 'finished'; started_at: string;
  direction: 'ida' | 'volta'; ended_at: string | null; last_lat: number | null; last_lng: number | null; last_at: string | null;
};
export type EventType = 'started' | 'boarded' | 'absent' | 'dropped' | 'finished';
export type TripEvent = {
  id: string; trip_id: string; student_id: string | null; type: EventType; created_at: string;
  lat: number | null; lng: number | null;
};
export type Absence = { id: string; student_id: string; date: string };
export type Period = 'manha' | 'tarde' | 'noite';
export const PERIODS: { id: Period; label: string }[] = [{ id: 'manha', label: 'Manhã' }, { id: 'tarde', label: 'Tarde' }, { id: 'noite', label: 'Noite' }];
export const periodsText = (p: Period[]) => p.length === 3 ? 'todos os turnos' : PERIODS.filter((x) => p.includes(x.id)).map((x) => x.label.toLowerCase()).join(' e ');
export type Driver = { id: string; company_id: string; name: string; email: string; phone: string | null; active: boolean };
export type RouteDriver = { route_id: string; driver_id: string; periods: Period[] };
export type LeadStatus = 'novo' | 'contatado' | 'matriculado' | 'descartado';
export type Lead = {
  id: string; created_at: string; company_id: string; route_id: string | null; guardian_name: string; phone: string; email: string | null;
  student_name: string; grade: string | null; home_address: string | null; home_lat: number; home_lng: number;
  school_name: string | null; school_lat: number; school_lng: number; est_pickup: string | null; quoted_price: number | null; status: LeadStatus;
};
export type VanOffer = {
  route_id: string; company_id: string; company_name: string; company_phone: string | null; van_name: string; school_name: string;
  detour_km: number; price_min: number | null; price_avg: number | null; price_max: number | null; pickup_time: string; entry_time: string; riders: number; nps: number | null; nps_count: number;
};
export type InvoiceStatus = 'pendente' | 'em_analise' | 'pago' | 'vencido' | 'cancelado' | 'erro';
export type Invoice = {
  id: string; company_id: string; student_id: string | null; guardian_id: string | null; student_name: string; guardian_name: string | null;
  guardian_phone: string | null; month: string; due_date: string; amount: number; fee_percent: number; status: InvoiceStatus; error: string | null;
  asaas_payment_id: string | null; pix_payload: string | null; pix_expires_at: string | null; paid_at: string | null; net_value: number | null;
  route_id: string | null; pix_key: string | null; pix_key_type: PixKeyType | null; pix_holder: string | null;
  proof_path: string | null; proof_at: string | null; paid_method: 'pix_asaas' | 'pix_manual' | 'dinheiro' | 'outro' | null; review_note: string | null;
};
