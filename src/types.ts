export type Company = { id: string; name: string; owner_id: string };
export type Route = {
  id: string; company_id: string; name: string; shift: 'ida' | 'volta'; school_name: string;
  school_lat: number | null; school_lng: number | null; driver_name: string | null;
  driver_email: string | null; van_plate: string | null;
};
export type Student = {
  id: string; company_id: string; route_id: string | null; name: string; grade: string | null;
  address: string | null; lat: number | null; lng: number | null; stop_order: number;
};
export type Guardian = { id: string; student_id: string; email: string; name: string | null; phone: string | null };
export type Trip = {
  id: string; route_id: string; driver_id: string; status: 'active' | 'finished'; started_at: string;
  direction: 'ida' | 'volta'; ended_at: string | null; last_lat: number | null; last_lng: number | null; last_at: string | null;
};
export type EventType = 'started' | 'boarded' | 'absent' | 'dropped' | 'finished';
export type TripEvent = {
  id: string; trip_id: string; student_id: string | null; type: EventType; created_at: string;
  lat: number | null; lng: number | null;
};
export type Absence = { id: string; student_id: string; date: string };
