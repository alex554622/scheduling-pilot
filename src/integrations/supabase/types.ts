export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      company_memberships: {
        Row: {
          location_id: string | null
          company_id: string
          department_id: string | null
          employee_code: string | null
          id: string
          is_active: boolean
          joined_at: string
          max_weekly_hours: number
          position: string | null
          position_id: string | null
          status: string
          status_changed_at: string
          status_changed_by: string | null
          status_reason: string | null
          user_id: string
        }
        Insert: {
          location_id?: string | null
          company_id: string
          department_id?: string | null
          employee_code?: string | null
          id?: string
          is_active?: boolean
          joined_at?: string
          max_weekly_hours?: number
          position?: string | null
          position_id?: string | null
          status?: string
          status_changed_at?: string
          status_changed_by?: string | null
          status_reason?: string | null
          user_id: string
        }
        Update: {
          location_id?: string | null
          company_id?: string
          department_id?: string | null
          employee_code?: string | null
          id?: string
          is_active?: boolean
          joined_at?: string
          max_weekly_hours?: number
          position?: string | null
          position_id?: string | null
          status?: string
          status_changed_at?: string
          status_changed_by?: string | null
          status_reason?: string | null
          user_id?: string
        }
        Relationships: []
      }
      company_join_requests: {
        Row: {
          company_id: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          message: string | null
          status: string
          user_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          message?: string | null
          status?: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          message?: string | null
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      app_settings: {
        Row: {
          key: string
          updated_at: string
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          value?: Json
        }
        Update: {
          key?: string
          updated_at?: string
          value?: Json
        }
        Relationships: []
      }
      break_reminder_dismissals: {
        Row: {
          company_id: string
          dismissed_at: string
          dismissed_by: string | null
          id: string
          kind: string
          stretch_start: string
          user_id: string
        }
        Insert: {
          company_id: string
          dismissed_at?: string
          dismissed_by?: string | null
          id?: string
          kind: string
          stretch_start: string
          user_id: string
        }
        Update: {
          company_id?: string
          dismissed_at?: string
          dismissed_by?: string | null
          id?: string
          kind?: string
          stretch_start?: string
          user_id?: string
        }
        Relationships: []
      }
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          after: Json | null
          before: Json | null
          company_id: string | null
          created_at: string
          entity_id: string | null
          entity_type: string
          id: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          after?: Json | null
          before?: Json | null
          company_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type: string
          id?: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          after?: Json | null
          before?: Json | null
          company_id?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
        }
        Relationships: []
      }
      ghost_sessions: {
        Row: {
          company_id: string
          ended_at: string | null
          id: string
          started_at: string
          super_admin_id: string
        }
        Insert: {
          company_id: string
          ended_at?: string | null
          id?: string
          started_at?: string
          super_admin_id: string
        }
        Update: {
          company_id?: string
          ended_at?: string | null
          id?: string
          started_at?: string
          super_admin_id?: string
        }
        Relationships: []
      }
      gps_off_grace: {
        Row: {
          company_id: string
          since: string
          user_id: string
        }
        Insert: {
          company_id: string
          since?: string
          user_id: string
        }
        Update: {
          company_id?: string
          since?: string
          user_id?: string
        }
        Relationships: []
      }
      kiosk_devices: {
        Row: {
          company_id: string
          created_at: string
          created_by: string | null
          failed_attempts: number
          id: string
          label: string
          last_used_at: string | null
          locked_until: string | null
          revoked_at: string | null
          token: string
        }
        Insert: {
          company_id: string
          created_at?: string
          created_by?: string | null
          failed_attempts?: number
          id?: string
          label?: string
          last_used_at?: string | null
          locked_until?: string | null
          revoked_at?: string | null
          token: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string | null
          failed_attempts?: number
          id?: string
          label?: string
          last_used_at?: string | null
          locked_until?: string | null
          revoked_at?: string | null
          token?: string
        }
        Relationships: []
      }
      kiosk_settings: {
        Row: {
          company_id: string
          display_mode: string
          idle_seconds: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          company_id: string
          display_mode?: string
          idle_seconds?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          company_id?: string
          display_mode?: string
          idle_seconds?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      plan_prices: {
        Row: { amount_cents: number; billing_interval: string; currency: string; id: string; plan_id: string; updated_at: string }
        Insert: { amount_cents: number; billing_interval: string; currency: string; id?: string; plan_id: string; updated_at?: string }
        Update: { amount_cents?: number; billing_interval?: string; currency?: string; id?: string; plan_id?: string; updated_at?: string }
        Relationships: []
      }
      storage_addons: {
        Row: { active: boolean; code: string; created_at: string; gb: number; id: string; sort_order: number }
        Insert: { active?: boolean; code: string; created_at?: string; gb: number; id?: string; sort_order?: number }
        Update: { active?: boolean; code?: string; created_at?: string; gb?: number; id?: string; sort_order?: number }
        Relationships: []
      }
      storage_addon_prices: {
        Row: { addon_id: string; amount_cents: number; currency: string; id: string; updated_at: string }
        Insert: { addon_id: string; amount_cents: number; currency: string; id?: string; updated_at?: string }
        Update: { addon_id?: string; amount_cents?: number; currency?: string; id?: string; updated_at?: string }
        Relationships: []
      }
      company_storage_addons: {
        Row: { addon_id: string; company_id: string; decided_at: string | null; decided_by: string | null; id: string; note: string; quantity: number; requested_at: string; requested_by: string | null; status: string }
        Insert: { addon_id: string; company_id: string; decided_at?: string | null; decided_by?: string | null; id?: string; note?: string; quantity?: number; requested_at?: string; requested_by?: string | null; status?: string }
        Update: { addon_id?: string; company_id?: string; decided_at?: string | null; decided_by?: string | null; id?: string; note?: string; quantity?: number; requested_at?: string; requested_by?: string | null; status?: string }
        Relationships: []
      }
      storage_reservations: {
        Row: { bucket: string; bytes: number; company_id: string; created_at: string; created_by: string | null; finished_at: string | null; id: string; path: string; status: string }
        Insert: { bucket: string; bytes: number; company_id: string; created_at?: string; created_by?: string | null; finished_at?: string | null; id?: string; path: string; status?: string }
        Update: { bucket?: string; bytes?: number; company_id?: string; created_at?: string; created_by?: string | null; finished_at?: string | null; id?: string; path?: string; status?: string }
        Relationships: []
      }
      company_storage_usage: {
        Row: { allowance_bytes: number; by_bucket: Json; company_id: string; files: number; measured_at: string; over_since: string | null; used_bytes: number }
        Insert: { allowance_bytes?: number; by_bucket?: Json; company_id: string; files?: number; measured_at?: string; over_since?: string | null; used_bytes?: number }
        Update: { allowance_bytes?: number; by_bucket?: Json; company_id?: string; files?: number; measured_at?: string; over_since?: string | null; used_bytes?: number }
        Relationships: []
      }
      kiosk_slides: {
        Row: {
          body: string | null
          company_id: string
          created_at: string
          created_by: string | null
          duration_seconds: number
          enabled: boolean
          id: string
          image_path: string | null
          kind: string
          position: number
          title: string | null
          updated_at: string
        }
        Insert: {
          body?: string | null
          company_id: string
          created_at?: string
          created_by?: string | null
          duration_seconds?: number
          enabled?: boolean
          id?: string
          image_path?: string | null
          kind: string
          position?: number
          title?: string | null
          updated_at?: string
        }
        Update: {
          body?: string | null
          company_id?: string
          created_at?: string
          created_by?: string | null
          duration_seconds?: number
          enabled?: boolean
          id?: string
          image_path?: string | null
          kind?: string
          position?: number
          title?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      employee_clock_codes: {
        Row: {
          code: string
          company_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          code: string
          company_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          code?: string
          company_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      clock_assignments: {
        Row: { company_id: string; created_at: string; id: string; name: string; position_id: string | null; sort_order: number }
        Insert: { company_id: string; created_at?: string; id?: string; name: string; position_id?: string | null; sort_order?: number }
        Update: { company_id?: string; created_at?: string; id?: string; name?: string; position_id?: string | null; sort_order?: number }
        Relationships: []
      }
      companies: {
        Row: {
          billing_country: string | null
          billing_mode: string
          created_at: string
          created_by: string | null
          default_location_id: string | null
          data_retention_months: number | null
          geofence_radius_m: number
          id: string
          join_code: string | null
          join_code_enabled: boolean
          latitude: number | null
          longitude: number | null
          members_can_leave: boolean
          name: string
          plan: string
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          settings: Json
          status: string
          timezone: string
        }
        Insert: {
          billing_country?: string | null
          billing_mode?: string
          created_at?: string
          created_by?: string | null
          default_location_id?: string | null
          data_retention_months?: number | null
          geofence_radius_m?: number
          id?: string
          join_code?: string | null
          join_code_enabled?: boolean
          latitude?: number | null
          longitude?: number | null
          members_can_leave?: boolean
          name: string
          plan?: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          settings?: Json
          status?: string
          timezone?: string
        }
        Update: {
          billing_country?: string | null
          billing_mode?: string
          created_at?: string
          created_by?: string | null
          default_location_id?: string | null
          data_retention_months?: number | null
          geofence_radius_m?: number
          id?: string
          join_code?: string | null
          join_code_enabled?: boolean
          latitude?: number | null
          longitude?: number | null
          members_can_leave?: boolean
          name?: string
          plan?: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          settings?: Json
          status?: string
          timezone?: string
        }
        Relationships: []
      }
      company_subscriptions: {
        Row: {
          billing_interval: string
          cancel_at_period_end: boolean
          complimentary_storage_gb: number
          price_override_cents: number | null
          storage_enforced: boolean
          storage_gb_override: number | null
          company_id: string
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          external_customer_id: string | null
          external_subscription_id: string | null
          id: string
          plan_id: string | null
          seats_limit: number | null
          status: string
          updated_at: string
        }
        Insert: {
          billing_interval?: string
          cancel_at_period_end?: boolean
          complimentary_storage_gb?: number
          price_override_cents?: number | null
          storage_enforced?: boolean
          storage_gb_override?: number | null
          company_id: string
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          external_customer_id?: string | null
          external_subscription_id?: string | null
          id?: string
          plan_id?: string | null
          seats_limit?: number | null
          status?: string
          updated_at?: string
        }
        Update: {
          billing_interval?: string
          cancel_at_period_end?: boolean
          complimentary_storage_gb?: number
          price_override_cents?: number | null
          storage_enforced?: boolean
          storage_gb_override?: number | null
          company_id?: string
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          external_customer_id?: string | null
          external_subscription_id?: string | null
          id?: string
          plan_id?: string | null
          seats_limit?: number | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_subscriptions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "pricing_plans"
            referencedColumns: ["id"]
          },
        ]
      }
      department_positions: {
        Row: {
          company_id: string
          created_at: string
          department_id: string
          id: string
          position_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          department_id: string
          id?: string
          position_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          department_id?: string
          id?: string
          position_id?: string
        }
        Relationships: []
      }
      department_rules: {
        Row: {
          company_id: string
          department_id: string
          rules: Json
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          company_id?: string
          department_id: string
          rules?: Json
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          company_id?: string
          department_id?: string
          rules?: Json
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "department_rules_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: true
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      position_rules: {
        Row: {
          id: string
          position_id: string
          company_id: string
          rules: Json
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: string
          position_id: string
          company_id?: string
          rules?: Json
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          position_id?: string
          company_id?: string
          rules?: Json
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      meal_break_adjustments: {
        Row: {
          id: string
          company_id: string
          user_id: string
          in_punch_id: string
          report_kind: string | null
          report_minutes: number | null
          report_note: string | null
          reported_at: string | null
          deduct_minutes: number | null
          decision_note: string | null
          decided_by: string | null
          decided_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          company_id: string
          user_id: string
          in_punch_id: string
          report_kind?: string | null
          report_minutes?: number | null
          report_note?: string | null
          reported_at?: string | null
          deduct_minutes?: number | null
          decision_note?: string | null
          decided_by?: string | null
          decided_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          company_id?: string
          user_id?: string
          in_punch_id?: string
          report_kind?: string | null
          report_minutes?: number | null
          report_note?: string | null
          reported_at?: string | null
          deduct_minutes?: number | null
          decision_note?: string | null
          decided_by?: string | null
          decided_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      departments: {
        Row: {
          location_id: string | null
          is_active: boolean
          company_id: string
          created_at: string
          description: string | null
          id: string
          name: string
        }
        Insert: {
          location_id?: string | null
          is_active?: boolean
          company_id: string
          created_at?: string
          description?: string | null
          id?: string
          name: string
        }
        Update: {
          location_id?: string | null
          is_active?: boolean
          company_id?: string
          created_at?: string
          description?: string | null
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "departments_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_availability: {
        Row: {
          company_id: string
          created_at: string
          effective_from: string | null
          effective_to: string | null
          employee_id: string
          end_time: string
          id: string
          is_available: boolean
          note: string | null
          start_time: string
          weekday: number
        }
        Insert: {
          company_id: string
          created_at?: string
          effective_from?: string | null
          effective_to?: string | null
          employee_id: string
          end_time: string
          id?: string
          is_available?: boolean
          note?: string | null
          start_time: string
          weekday: number
        }
        Update: {
          company_id?: string
          created_at?: string
          effective_from?: string | null
          effective_to?: string | null
          employee_id?: string
          end_time?: string
          id?: string
          is_available?: boolean
          note?: string | null
          start_time?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "employee_availability_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_locations: {
        Row: {
          company_id: string
          created_at: string
          employee_id: string
          id: string
          location_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          employee_id: string
          id?: string
          location_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          employee_id?: string
          id?: string
          location_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_locations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_locations_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_positions: {
        Row: {
          company_id: string
          created_at: string
          employee_id: string
          id: string
          is_primary: boolean
          position_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          employee_id: string
          id?: string
          is_primary?: boolean
          position_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          employee_id?: string
          id?: string
          is_primary?: boolean
          position_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_positions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_positions_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
        ]
      }
      employment_separations: {
        Row: {
          company_id: string
          id: string
          note: string | null
          prior_department_id: string | null
          prior_employee_code: string | null
          prior_full_name: string
          prior_max_weekly_hours: number | null
          prior_position: string | null
          prior_position_id: string | null
          prior_roles: Database["public"]["Enums"]["app_role"][]
          reason: Database["public"]["Enums"]["separation_reason"]
          rehired_at: string | null
          rehired_by: string | null
          separated_at: string
          separated_by: string | null
          user_id: string
        }
        Insert: {
          company_id: string
          id?: string
          note?: string | null
          prior_department_id?: string | null
          prior_employee_code?: string | null
          prior_full_name?: string
          prior_max_weekly_hours?: number | null
          prior_position?: string | null
          prior_position_id?: string | null
          prior_roles?: Database["public"]["Enums"]["app_role"][]
          reason: Database["public"]["Enums"]["separation_reason"]
          rehired_at?: string | null
          rehired_by?: string | null
          separated_at?: string
          separated_by?: string | null
          user_id: string
        }
        Update: {
          company_id?: string
          id?: string
          note?: string | null
          prior_department_id?: string | null
          prior_employee_code?: string | null
          prior_full_name?: string
          prior_max_weekly_hours?: number | null
          prior_position?: string | null
          prior_position_id?: string | null
          prior_roles?: Database["public"]["Enums"]["app_role"][]
          reason?: Database["public"]["Enums"]["separation_reason"]
          rehired_at?: string | null
          rehired_by?: string | null
          separated_at?: string
          separated_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employment_separations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          company_id: string
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string
          role: Database["public"]["Enums"]["app_role"]
          status: string
          token: string
        }
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          company_id: string
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by: string
          role: Database["public"]["Enums"]["app_role"]
          status?: string
          token?: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          company_id?: string
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string
          role?: Database["public"]["Enums"]["app_role"]
          status?: string
          token?: string
        }
        Relationships: []
      }
      location_moves: {
        Row: {
          at: string
          company_id: string
          created_at: string
          id: string
          location_id: string
          user_id: string
        }
        Insert: {
          at?: string
          company_id: string
          created_at?: string
          id?: string
          location_id: string
          user_id: string
        }
        Update: {
          at?: string
          company_id?: string
          created_at?: string
          id?: string
          location_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "location_moves_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "location_moves_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
        ]
      }
      member_visibility: {
        Row: {
          company_id: string
          mode: string
          updated_at: string
          user_id: string
        }
        Insert: {
          company_id: string
          mode: string
          updated_at?: string
          user_id: string
        }
        Update: {
          company_id?: string
          mode?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "member_visibility_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      locations: {
        Row: {
          is_active: boolean
          address: string | null
          company_id: string
          created_at: string
          geofence_radius_m: number
          id: string
          latitude: number | null
          longitude: number | null
          name: string
        }
        Insert: {
          is_active?: boolean
          address?: string | null
          company_id: string
          created_at?: string
          geofence_radius_m?: number
          id?: string
          latitude?: number | null
          longitude?: number | null
          name: string
        }
        Update: {
          is_active?: boolean
          address?: string | null
          company_id?: string
          created_at?: string
          geofence_radius_m?: number
          id?: string
          latitude?: number | null
          longitude?: number | null
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "locations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          company_id: string | null
          created_at: string
          id: string
          link: string | null
          read_at: string | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          body?: string | null
          company_id?: string | null
          created_at?: string
          id?: string
          link?: string | null
          read_at?: string | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          body?: string | null
          company_id?: string | null
          created_at?: string
          id?: string
          link?: string | null
          read_at?: string | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      positions: {
        Row: {
          is_active: boolean
          diff_enabled: boolean
          diff_end: string
          diff_label: string
          diff_start: string
          paid_meal_breaks: boolean
          color: string
          company_id: string
          created_at: string
          description: string | null
          id: string
          name: string
        }
        Insert: {
          is_active?: boolean
          diff_enabled?: boolean
          diff_end?: string
          diff_label?: string
          diff_start?: string
          paid_meal_breaks?: boolean
          color?: string
          company_id: string
          created_at?: string
          description?: string | null
          id?: string
          name: string
        }
        Update: {
          is_active?: boolean
          diff_enabled?: boolean
          diff_end?: string
          diff_label?: string
          diff_start?: string
          paid_meal_breaks?: boolean
          color?: string
          company_id?: string
          created_at?: string
          description?: string | null
          id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "positions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      pricing_plans: {
        Row: {
          active: boolean
          capabilities: Json
          capacity: string
          code: string | null
          description: string
          is_custom: boolean
          is_legacy: boolean
          storage_gb: number | null
          created_at: string
          featured: boolean
          features: Json
          id: string
          max_employees: number | null
          name: string
          price_cents: number
          sort_order: number
          updated_at: string
        }
        Insert: {
          active?: boolean
          capabilities?: Json
          capacity?: string
          code?: string | null
          description?: string
          is_custom?: boolean
          is_legacy?: boolean
          storage_gb?: number | null
          created_at?: string
          featured?: boolean
          features?: Json
          id?: string
          max_employees?: number | null
          name: string
          price_cents?: number
          sort_order?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          capabilities?: Json
          capacity?: string
          code?: string | null
          description?: string
          is_custom?: boolean
          is_legacy?: boolean
          storage_gb?: number | null
          created_at?: string
          featured?: boolean
          features?: Json
          id?: string
          max_employees?: number | null
          name?: string
          price_cents?: number
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          company_id: string | null
          created_at: string
          department_id: string | null
          employee_code: string | null
          full_name: string
          id: string
          is_active: boolean
          max_weekly_hours: number
          notification_prefs: Json
          pending_company_id: string | null
          phone: string | null
          position: string | null
          position_id: string | null
        }
        Insert: {
          company_id?: string | null
          created_at?: string
          department_id?: string | null
          employee_code?: string | null
          full_name?: string
          id: string
          is_active?: boolean
          max_weekly_hours?: number
          notification_prefs?: Json
          pending_company_id?: string | null
          phone?: string | null
          position?: string | null
          position_id?: string | null
        }
        Update: {
          company_id?: string | null
          created_at?: string
          department_id?: string | null
          employee_code?: string | null
          full_name?: string
          id?: string
          is_active?: boolean
          max_weekly_hours?: number
          notification_prefs?: Json
          pending_company_id?: string | null
          phone?: string | null
          position?: string | null
          position_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_pending_company_id_fkey"
            columns: ["pending_company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
        ]
      }
      schedules: {
        Row: {
          company_id: string
          created_at: string
          created_by: string | null
          department_id: string | null
          ends_on: string
          id: string
          location_id: string | null
          name: string
          published_at: string | null
          published_by: string | null
          starts_on: string
          status: string
        }
        Insert: {
          company_id: string
          created_at?: string
          created_by?: string | null
          department_id?: string | null
          ends_on: string
          id?: string
          location_id?: string | null
          name: string
          published_at?: string | null
          published_by?: string | null
          starts_on: string
          status?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string | null
          department_id?: string | null
          ends_on?: string
          id?: string
          location_id?: string | null
          name?: string
          published_at?: string | null
          published_by?: string | null
          starts_on?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "schedules_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "schedules_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "schedules_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_templates: {
        Row: {
          break_minutes: number
          color: string
          company_id: string
          created_at: string
          department_id: string | null
          end_time: string
          id: string
          location_id: string | null
          name: string
          position_id: string | null
          required_headcount: number
          sort_order: number | null
          start_time: string
        }
        Insert: {
          break_minutes?: number
          color?: string
          company_id: string
          created_at?: string
          department_id?: string | null
          end_time: string
          id?: string
          location_id?: string | null
          name: string
          position_id?: string | null
          required_headcount?: number
          sort_order?: number | null
          start_time: string
        }
        Update: {
          break_minutes?: number
          color?: string
          company_id?: string
          created_at?: string
          department_id?: string | null
          end_time?: string
          id?: string
          location_id?: string | null
          name?: string
          position_id?: string | null
          required_headcount?: number
          sort_order?: number | null
          start_time?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_templates_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_templates_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_templates_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_templates_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
        ]
      }
      request_approvals: {
        Row: {
          approver_id: string
          comment: string | null
          company_id: string
          created_at: string
          decided_at: string | null
          decision: string | null
          id: string
          request_id: string
          request_type: string
          stage: string
        }
        Insert: {
          approver_id: string
          comment?: string | null
          company_id: string
          created_at?: string
          decided_at?: string | null
          decision?: string | null
          id?: string
          request_id: string
          request_type: string
          stage: string
        }
        Update: {
          approver_id?: string
          comment?: string | null
          company_id?: string
          created_at?: string
          decided_at?: string | null
          decision?: string | null
          id?: string
          request_id?: string
          request_type?: string
          stage?: string
        }
        Relationships: []
      }
      shift_trades: {
        Row: {
          approval_stage: string | null
          company_id: string
          created_at: string
          from_employee_id: string
          id: string
          shift_id: string
          status: string
          to_employee_id: string
          to_shift_id: string | null
        }
        Insert: {
          company_id: string
          created_at?: string
          from_employee_id: string
          id?: string
          shift_id: string
          status?: string
          to_employee_id: string
          to_shift_id?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          from_employee_id?: string
          id?: string
          shift_id?: string
          status?: string
          to_employee_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_trades_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_trades_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "shifts"
            referencedColumns: ["id"]
          },
        ]
      }
      shifts: {
        Row: {
          break_minutes: number
          color: string
          company_id: string
          created_at: string
          department_id: string | null
          employee_id: string | null
          ends_at: string
          id: string
          location_id: string | null
          notes: string | null
          position: string
          position_id: string | null
          published: boolean
          schedule_id: string | null
          starts_at: string
          template_id: string | null
        }
        Insert: {
          break_minutes?: number
          color?: string
          company_id: string
          created_at?: string
          department_id?: string | null
          employee_id?: string | null
          ends_at: string
          id?: string
          location_id?: string | null
          notes?: string | null
          position?: string
          position_id?: string | null
          published?: boolean
          schedule_id?: string | null
          starts_at: string
          template_id?: string | null
        }
        Update: {
          break_minutes?: number
          color?: string
          company_id?: string
          created_at?: string
          department_id?: string | null
          employee_id?: string | null
          ends_at?: string
          id?: string
          location_id?: string | null
          notes?: string | null
          position?: string
          position_id?: string | null
          published?: boolean
          schedule_id?: string | null
          starts_at?: string
          template_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shifts_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shifts_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shifts_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shifts_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shifts_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "schedules"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shifts_template_id_fkey"
            columns: ["template_id"]
            isOneToOne: false
            referencedRelation: "shift_templates"
            referencedColumns: ["id"]
          },
        ]
      }
      company_messages: {
        Row: {
          author_id: string
          body: string
          company_id: string
          created_at: string
          department_ids: string[] | null
          id: string
          is_announcement: boolean
        }
        Insert: {
          author_id: string
          body: string
          company_id: string
          created_at?: string
          department_ids?: string[] | null
          id?: string
          is_announcement?: boolean
        }
        Update: {
          author_id?: string
          body?: string
          company_id?: string
          created_at?: string
          department_ids?: string[] | null
          id?: string
          is_announcement?: boolean
        }
        Relationships: []
      }
      supervisor_assignments: {
        Row: {
          company_id: string
          created_at: string
          created_by: string | null
          department_id: string
          employee_id: string | null
          id: string
          supervisor_id: string
        }
        Insert: {
          company_id: string
          created_at?: string
          created_by?: string | null
          department_id: string
          employee_id?: string | null
          id?: string
          supervisor_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          created_by?: string | null
          department_id?: string
          employee_id?: string | null
          id?: string
          supervisor_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "supervisor_assignments_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supervisor_assignments_department_id_fkey"
            columns: ["department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["id"]
          },
        ]
      }
      time_off_requests: {
        Row: {
          approval_stage: string | null
          company_id: string
          created_at: string
          employee_id: string
          end_date: string
          id: string
          kind: string
          note: string | null
          start_date: string
          status: string
        }
        Insert: {
          company_id: string
          created_at?: string
          employee_id: string
          end_date: string
          id?: string
          kind?: string
          note?: string | null
          start_date: string
          status?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          employee_id?: string
          end_date?: string
          id?: string
          kind?: string
          note?: string | null
          start_date?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_off_requests_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      timecard_notes: {
        Row: {
          author_name: string
          company_id: string
          created_at: string
          created_by: string | null
          hours: number | null
          id: string
          kind: string
          note: string
          note_date: string
          user_id: string
        }
        Insert: {
          author_name?: string
          company_id: string
          created_at?: string
          created_by?: string | null
          hours?: number | null
          id?: string
          kind?: string
          note: string
          note_date: string
          user_id: string
        }
        Update: {
          author_name?: string
          company_id?: string
          created_at?: string
          created_by?: string | null
          hours?: number | null
          id?: string
          kind?: string
          note?: string
          note_date?: string
          user_id?: string
        }
        Relationships: []
      }
      time_punch_audit: {
        Row: {
          action: string
          actor_id: string
          after: Json | null
          before: Json | null
          company_id: string
          created_at: string
          id: string
          punch_id: string | null
          reason: string
          user_id: string
        }
        Insert: {
          action: string
          actor_id: string
          after?: Json | null
          before?: Json | null
          company_id: string
          created_at?: string
          id?: string
          punch_id?: string | null
          reason: string
          user_id: string
        }
        Update: {
          action?: string
          actor_id?: string
          after?: Json | null
          before?: Json | null
          company_id?: string
          created_at?: string
          id?: string
          punch_id?: string | null
          reason?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_punch_audit_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
      time_punches: {
        Row: {
          accuracy_m: number | null
          assignment: string | null
          at: string
          break_minutes: number | null
          company_id: string
          created_at: string
          distance_m: number | null
          id: string
          kind: string
          latitude: number | null
          location_id: string | null
          longitude: number | null
          note: string | null
          user_id: string
          within_geofence: boolean
        }
        Insert: {
          accuracy_m?: number | null
          at?: string
          break_minutes?: number | null
          company_id: string
          created_at?: string
          distance_m?: number | null
          id?: string
          kind: string
          latitude?: number | null
          location_id?: string | null
          longitude?: number | null
          note?: string | null
          user_id: string
          within_geofence?: boolean
        }
        Update: {
          accuracy_m?: number | null
          at?: string
          break_minutes?: number | null
          company_id?: string
          created_at?: string
          distance_m?: number | null
          id?: string
          kind?: string
          latitude?: number | null
          location_id?: string | null
          longitude?: number | null
          note?: string | null
          user_id?: string
          within_geofence?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "time_punches_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_punches_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          company_id: string | null
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          company_id?: string | null
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          company_id?: string | null
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "companies"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      company_members: {
        Row: {
          location_id: string | null
          company_id: string
          created_at: string
          department_id: string | null
          employee_code: string | null
          full_name: string
          id: string
          is_active: boolean
          joined_at: string
          max_weekly_hours: number
          phone: string | null
          position: string | null
          position_id: string | null
          status: string
        }
        Insert: {
          [_ in never]: never
        }
        Update: {
          location_id?: string | null
          department_id?: string | null
          employee_code?: string | null
          full_name?: string
          is_active?: boolean
          max_weekly_hours?: number
          phone?: string | null
          position?: string | null
          position_id?: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      my_rule_departments: { Args: never; Returns: string[] }
      can_manage_position_rules: { Args: { _position: string; _user: string }; Returns: boolean }
      report_meal_break: {
        Args: { _in_punch: string; _kind: string | null; _minutes?: number | null; _note?: string | null }
        Returns: Database["public"]["Tables"]["meal_break_adjustments"]["Row"]
      }
      set_meal_deduction: {
        Args: { _in_punch: string; _minutes: number | null; _note?: string | null }
        Returns: Database["public"]["Tables"]["meal_break_adjustments"]["Row"]
      }
      schedule_roster: {
        Args: never
        Returns: {
          id: string
          full_name: string
          position: string | null
          position_id: string | null
          department_id: string | null
        }[]
      }
      schedule_time_off: {
        Args: { _from: string; _to: string }
        Returns: { employee_id: string; start_date: string; end_date: string; kind: string }[]
      }
      can_manage_team_rules: {
        Args: { _department: string; _user: string }
        Returns: boolean
      }
      my_companies: {
        Args: never
        Returns: {
          company_id: string
          company_status: string
          is_selected: boolean
          membership_status: string
          name: string
          roles: string[]
          unread: number
        }[]
      }
      switch_company: { Args: { _company: string }; Returns: undefined }
      my_join_requests: {
        Args: never
        Returns: {
          company_id: string
          company_name: string
          created_at: string
          decided_at: string | null
          decision_note: string | null
          id: string
          message: string | null
          status: string
        }[]
      }
      lookup_company_code: { Args: { _code: string }; Returns: Json }
      request_to_join: { Args: { _code: string; _message?: string }; Returns: Json }
      cancel_join_request: { Args: { _request: string }; Returns: undefined }
      decide_join_request: {
        Args: {
          _request: string
          _approve: boolean
          _role?: Database["public"]["Enums"]["app_role"]
          _department?: string
          _position_id?: string
          _position?: string
          _note?: string
        }
        Returns: undefined
      }
      set_member_role: {
        Args: { _user: string; _role: Database["public"]["Enums"]["app_role"] }
        Returns: undefined
      }
      suspend_membership: { Args: { _user: string; _reason?: string }; Returns: undefined }
      reinstate_membership: { Args: { _user: string }; Returns: undefined }
      leave_company: { Args: { _company: string }; Returns: undefined }
      regenerate_join_code: { Args: never; Returns: string }
      set_membership_policy: {
        Args: { _join_code_enabled?: boolean; _members_can_leave?: boolean }
        Returns: undefined
      }
      accept_invitation: { Args: { _token: string }; Returns: string }
      is_platform_admin: { Args: never; Returns: boolean }
      manager_delete_punch_range: {
        Args: {
          _company: string
          _user: string | null
          _from: string
          _to: string
          _reason: string
        }
        Returns: number
      }
      company_history_stats: { Args: { _company: string }; Returns: Json }
      purge_company_history: { Args: { _company: string }; Returns: Json }
      create_kiosk_device: {
        Args: { _label?: string }
        Returns: Database["public"]["Tables"]["kiosk_devices"]["Row"]
      }
      revoke_kiosk_device: { Args: { _id: string }; Returns: undefined }
      set_punch_location: {
        Args: { _punch: string; _location: string | null }
        Returns: undefined
      }
      switch_location: {
        Args: { _location: string; _lat: number; _lng: number; _accuracy?: number }
        Returns: Database["public"]["Tables"]["location_moves"]["Row"]
      }
      set_employee_clock_code: { Args: { _user: string; _code?: string | null }; Returns: string }
      clear_employee_clock_code: { Args: { _user: string }; Returns: undefined }
      kiosk_device_info: { Args: { _token: string }; Returns: Json }
      kiosk_display: { Args: { _token: string }; Returns: Json }
      kiosk_face_info: { Args: { _token: string }; Returns: Json }
      kiosk_face_match: { Args: { _token: string; _descriptor: number[] }; Returns: Json }
      enroll_employee_face: {
        Args: { _user: string; _samples: Json; _consent: boolean }
        Returns: undefined
      }
      clear_employee_face: { Args: { _user: string }; Returns: undefined }
      face_enrollment_status: {
        Args: never
        Returns: {
          user_id: string
          approved: boolean
          samples: number | null
          updated_at: string | null
          pending_at: string | null
          matches_current: boolean | null
        }[]
      }
      approve_employee_face: { Args: { _user: string }; Returns: undefined }
      reject_employee_face: { Args: { _user: string }; Returns: undefined }
      submit_my_face: { Args: { _samples: Json; _consent: boolean }; Returns: undefined }
      my_face_status: { Args: never; Returns: Json }
      remove_my_face: { Args: never; Returns: undefined }
      purge_expired_face_data: { Args: never; Returns: Json }
      reorder_kiosk_slides: { Args: { _ids: string[] }; Returns: undefined }
      kiosk_state: { Args: { _token: string; _code: string }; Returns: Json }
      kiosk_punch: {
        Args: { _token: string; _code: string; _action: string; _minutes?: number | null }
        Returns: Json
      }
      approve_membership: { Args: { _user: string }; Returns: undefined }
      start_ghost_session: { Args: { _company: string }; Returns: undefined }
      end_ghost_session: { Args: never; Returns: undefined }
      bootstrap_company: { Args: { _name: string }; Returns: string }
      remove_company_member: {
        Args: {
          _user: string
          _reason?: Database["public"]["Enums"]["separation_reason"]
          _note?: string
        }
        Returns: undefined
      }
      rehire_company_member: { Args: { _user: string }; Returns: undefined }
      forget_former_member: { Args: { _user: string }; Returns: undefined }
      break_punch: {
        Args: {
          _accuracy?: number
          _lat: number | null
          _lng: number | null
          _minutes?: number
        }
        Returns: {
          accuracy_m: number | null
          at: string
          break_minutes: number | null
          company_id: string
          created_at: string
          distance_m: number | null
          id: string
          kind: string
          latitude: number | null
          longitude: number | null
          note: string | null
          user_id: string
          within_geofence: boolean
        }
        SetofOptions: {
          from: "*"
          to: "time_punches"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      check_shift_conflicts: {
        Args: {
          _employee_id: string
          _ends_at: string
          _position_id?: string
          _shift_id?: string
          _starts_at: string
        }
        Returns: {
          code: string
          message: string
          severity: string
        }[]
      }
      check_trade_conflicts: {
        Args: { _shift_id: string; _to_employee_id: string }
        Returns: {
          code: string
          message: string
          severity: string
        }[]
      }
      approve_trade: { Args: { _trade: string; _approve: boolean; _comment?: string | null }; Returns: Json }
      supervisor_decide: {
        Args: { _type: string; _request: string; _approve: boolean; _comment?: string | null }
        Returns: string
      }
      respond_to_trade: { Args: { _trade: string; _accept: boolean }; Returns: Json }
      decide_time_off: { Args: { _request: string; _approve: boolean; _comment?: string | null }; Returns: number }
      manager_record_absence: {
        Args: { _employee: string; _kind: string; _start: string; _end: string; _note?: string | null }
        Returns: string
      }
      manager_remove_absence: { Args: { _request: string }; Returns: undefined }
      delete_requests: { Args: { _type: string; _ids: string[] }; Returns: number }
      edit_time_off: {
        Args: { _request: string; _start: string; _end: string; _kind: string; _note: string | null; _status: string }
        Returns: number
      }
      remove_time_off_day: { Args: { _request: string; _day: string }; Returns: string | null }
      edit_trade: {
        Args: { _trade: string; _status: string }
        Returns: Database["public"]["Tables"]["shift_trades"]["Row"]
      }
      cancel_time_off: { Args: { _request: string }; Returns: undefined }
      claim_super_admin: { Args: never; Returns: boolean }
      dismiss_break_reminder: { Args: { _user: string; _kind: string; _stretch_start: string }; Returns: undefined }
      company_presence: {
        Args: never
        Returns: {
          full_name: string
          job_title: string | null
          status: string
          user_id: string
        }[]
      }
      admin_accounts: {
        Args: never
        Returns: {
          user_id: string
          email: string | null
          email_confirmed: boolean
          created_at: string
          last_sign_in_at: string | null
          full_name: string
          company_id: string | null
          company_name: string | null
          pending_company_id: string | null
          pending_company_name: string | null
          is_active: boolean
          has_profile: boolean
          roles: string[]
        }[]
      }
      admin_set_user_company: { Args: { _user: string; _company: string | null }; Returns: undefined }
      admin_set_user_role: {
        Args: { _user: string; _company: string | null; _role: string | null }
        Returns: undefined
      }
      admin_delete_user: { Args: { _user: string }; Returns: undefined }
      admin_set_temp_password: { Args: { _user: string; _password?: string | null }; Returns: string }
      can_reset_password: { Args: { _actor: string; _target: string; _company: string }; Returns: boolean }
      my_password_change_required: { Args: never; Returns: boolean }
      finish_password_change: { Args: never; Returns: boolean }
      admin_review_company: {
        Args: { _company: string; _approve: boolean; _note?: string | null }
        Returns: undefined
      }
      admin_companies: {
        Args: never
        Returns: {
          id: string
          name: string
          status: string
          plan: string
          billing_mode: string
          join_code: string | null
          created_at: string
          timezone: string
          data_retention_months: number | null
          business_phone: string | null
          business_address: string | null
          created_by: string | null
          creator_name: string | null
          creator_email: string | null
          creator_email_confirmed: boolean
          creator_phone: string | null
          creator_last_sign_in_at: string | null
          reviewed_at: string | null
          reviewed_by_name: string | null
          review_note: string | null
          member_count: number
          admin_count: number
          inactive_count: number
          pending_join_count: number
          sub_status: string
          plan_name: string | null
          period_end: string | null
          last_punch_at: string | null
        }[]
      }
      billing_overview: {
        Args: never
        Returns: {
          admin_email: string | null
          amount_cents: number
          company_id: string
          company_name: string
          company_status: string
          days_until: number | null
          overdue: boolean
          period_end: string | null
          plan_name: string
          sub_status: string
        }[]
      }
      extend_subscription: { Args: { _company: string; _days: number; _reason?: string }; Returns: string }
      mark_invoice_sent: { Args: { _invoice: string; _to: string }; Returns: Json }
      mark_subscription_paid: { Args: { _company: string; _months?: number; _note?: string }; Returns: Json }
      next_invoice_number: { Args: never; Returns: string }
      set_billing_date: { Args: { _company: string; _date: string; _reason?: string }; Returns: string }
      suspend_company_for_nonpayment: { Args: { _company: string; _reason?: string }; Returns: undefined }
      company_capabilities: { Args: { _company: string }; Returns: Json }
      company_has_capability: { Args: { _company: string; _key: string }; Returns: boolean }
      company_plan_id: { Args: { _company: string }; Returns: string }
      company_seat_limit: { Args: { _company: string }; Returns: number }
      company_plan_summary: { Args: { _company: string }; Returns: Json }
      reserve_storage: { Args: { _company: string; _bucket: string; _path: string; _bytes: number }; Returns: string }
      finish_storage_reservation: { Args: { _id: string; _committed: boolean }; Returns: undefined }
      reconcile_storage_usage: { Args: never; Returns: Json }
      set_storage_enforcement: { Args: { _company: string; _on: boolean }; Returns: undefined }
      move_company_to_plan: { Args: { _company: string; _plan: string; _note?: string }; Returns: undefined }
      storage_overview: {
        Args: never
        Returns: {
          company_id: string
          company_name: string
          company_status: string
          plan_name: string
          plan_is_legacy: boolean
          employees: number
          employee_limit: number | null
          used_bytes: number
          reserved_bytes: number
          allowance_bytes: number
          files: number
          storage_enforced: boolean
          over_since: string | null
          measured_at: string | null
          pending_addon_requests: number
        }[]
      }
      plan_migration_preview: {
        Args: never
        Returns: {
          company_id: string
          company_name: string
          company_status: string
          sub_status: string
          current_plan: string
          current_price_cents: number | null
          current_currency: string
          employees: number
          used_bytes: number
          currency: string
          billing_interval: string
          suggested_plan_id: string | null
          suggested_plan: string | null
          suggested_price_cents: number | null
          suggested_max_employees: number | null
          suggested_storage_gb: number | null
        }[]
      }
      request_storage_addon: { Args: { _company: string; _addon: string; _quantity?: number }; Returns: Json }
      set_storage_addon_status: { Args: { _id: string; _status: string; _note?: string }; Returns: Json }
      set_company_billing_profile: {
        Args: {
          _company: string
          _country: string
          _interval: string
          _complimentary_gb: number
          _storage_override_gb: number | null
          _price_override_cents: number | null
        }
        Returns: undefined
      }
      company_trial_status: { Args: { _company: string }; Returns: Json }
      trial_days: { Args: never; Returns: number }
      trial_plan_id: { Args: never; Returns: string }
      default_plan_capabilities: { Args: never; Returns: Json }
      clock_punch: {
        Args: {
          _accuracy?: number
          _lat: number | null
          _lng: number | null
          _kind?: "in" | "out" | null
        }
        Returns: {
          accuracy_m: number | null
          at: string
          break_minutes: number | null
          company_id: string
          created_at: string
          distance_m: number | null
          id: string
          kind: string
          latitude: number | null
          longitude: number | null
          note: string | null
          user_id: string
          within_geofence: boolean
        }
        SetofOptions: {
          from: "*"
          to: "time_punches"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      company_can_schedule: { Args: { _company: string }; Returns: boolean }
      current_company_id: { Args: never; Returns: string }
      discard_schedule: { Args: { _schedule_id: string }; Returns: number }
      generate_company_join_code: { Args: never; Returns: string }
      generate_schedule: {
        Args: {
          _allow_overtime?: boolean
          _employee_ids?: string[]
          _ends_on: string
          _name: string
          _respect_availability?: boolean
          _rules: Json
          _starts_on: string
        }
        Returns: Json
      }
      get_invitation_by_token: {
        Args: { _token: string }
        Returns: {
          company_id: string
          company_name: string
          email: string
          expires_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          status: string
        }[]
      }
      has_role: {
        Args: {
          _company?: string
          _role: Database["public"]["Enums"]["app_role"]
          _user: string
        }
        Returns: boolean
      }
      haversine_m: {
        Args: { lat1: number; lat2: number; lon1: number; lon2: number }
        Returns: number
      }
      is_company_manager: {
        Args: { _company: string; _user: string }
        Returns: boolean
      }
      is_supervisor: {
        Args: { _company: string; _user: string }
        Returns: boolean
      }
      managed_employee_ids: { Args: Record<PropertyKey, never>; Returns: string[] }
      supervises: {
        Args: { _employee: string; _user: string }
        Returns: boolean
      }
      join_company: { Args: { _company: string }; Returns: undefined }
      join_company_by_code: { Args: { _code: string }; Returns: string }
      manager_delete_punch: {
        Args: { _id: string; _reason: string }
        Returns: undefined
      }
      manager_insert_punch: {
        Args: { _at: string; _kind: string; _minutes?: number | null; _reason: string; _user_id: string }
        Returns: {
          accuracy_m: number | null
          at: string
          break_minutes: number | null
          company_id: string
          created_at: string
          distance_m: number | null
          id: string
          kind: string
          latitude: number | null
          longitude: number | null
          note: string | null
          user_id: string
          within_geofence: boolean
        }
        SetofOptions: {
          from: "*"
          to: "time_punches"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      manager_update_punch: {
        Args: { _at: string; _id: string; _kind: string; _minutes?: number | null; _reason: string }
        Returns: {
          accuracy_m: number | null
          at: string
          break_minutes: number | null
          company_id: string
          created_at: string
          distance_m: number | null
          id: string
          kind: string
          latitude: number | null
          longitude: number | null
          note: string | null
          user_id: string
          within_geofence: boolean
        }
        SetofOptions: {
          from: "*"
          to: "time_punches"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      reject_membership: { Args: { _user: string }; Returns: undefined }
      company_name_available: { Args: { _name: string }; Returns: boolean }
      my_assignments: {
        Args: never
        Returns: { company_id: string; created_at: string; id: string; name: string; position_id: string | null; sort_order: number }[]
      }
      set_punch_assignment: { Args: { _punch: string; _assignment: string }; Returns: undefined }
      set_default_location: { Args: { _location: string }; Returns: undefined }
      set_company_location: {
        Args: { _lat: number; _lng: number; _radius: number }
        Returns: undefined
      }
    }
    Enums: {
      app_role: "super_admin" | "company_admin" | "supervisor" | "employee"
      separation_reason: "rehire" | "laid_off" | "other"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["super_admin", "company_admin", "supervisor", "employee"],
      separation_reason: ["rehire", "laid_off", "other"],
    },
  },
} as const
