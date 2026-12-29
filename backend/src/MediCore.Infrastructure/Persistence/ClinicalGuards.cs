namespace MediCore.Infrastructure.Persistence;

/// <summary>
/// What the database itself refuses, whoever asks (spec §4.3, §15): a log or an amendment is never
/// changed or removed, a signed consultation is never deleted or unsigned, and its words change only
/// in a transaction that has written an amendment for them. Run by the first migration.
/// </summary>
public static class ClinicalGuards
{
    public const string Up = """
        CREATE FUNCTION medicore_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
        END $$;

        CREATE TRIGGER "TR_AuditLogs_AppendOnly" BEFORE UPDATE OR DELETE ON "AuditLogs" FOR EACH ROW EXECUTE FUNCTION medicore_append_only();
        CREATE TRIGGER "TR_RecordAccesses_AppendOnly" BEFORE UPDATE OR DELETE ON "RecordAccesses" FOR EACH ROW EXECUTE FUNCTION medicore_append_only();
        CREATE TRIGGER "TR_EncounterAmendments_AppendOnly" BEFORE UPDATE OR DELETE ON "EncounterAmendments" FOR EACH ROW EXECUTE FUNCTION medicore_append_only();

        CREATE FUNCTION medicore_signed_encounter() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF OLD."Status" NOT IN (4, 5) THEN
                IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
                RETURN NEW;
            END IF;
            IF TG_OP = 'DELETE' THEN
                RAISE EXCEPTION 'A signed consultation is not deleted' USING ERRCODE = 'restrict_violation';
            END IF;
            IF NEW."Status" NOT IN (4, 5)
                OR (NEW."PatientId", NEW."DoctorId", NEW."BranchId", NEW."Number", NEW."VisitDate", NEW."SignedAt", NEW."SignedBy")
                    IS DISTINCT FROM (OLD."PatientId", OLD."DoctorId", OLD."BranchId", OLD."Number", OLD."VisitDate", OLD."SignedAt", OLD."SignedBy")
                OR (NEW."FollowUpOn", NEW."TemplateId", NEW."TemplateValues", NEW."DoctorNotes")
                    IS DISTINCT FROM (OLD."FollowUpOn", OLD."TemplateId", OLD."TemplateValues", OLD."DoctorNotes") THEN
                RAISE EXCEPTION 'A signed consultation is corrected by an amendment only' USING ERRCODE = 'restrict_violation';
            END IF;
            RETURN NEW;
        END $$;

        CREATE TRIGGER "TR_Encounters_Signed" BEFORE UPDATE OR DELETE ON "Encounters" FOR EACH ROW EXECUTE FUNCTION medicore_signed_encounter();

        -- Checked as the transaction commits: by then the amendment that explains the change must be there.
        CREATE FUNCTION medicore_amended_encounter() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
            section record;
        BEGIN
            FOR section IN
                SELECT * FROM (VALUES
                    ('chiefComplaint', OLD."ChiefComplaint", NEW."ChiefComplaint"),
                    ('symptoms', OLD."Symptoms", NEW."Symptoms"),
                    ('historyOfPresentIllness', OLD."HistoryOfPresentIllness", NEW."HistoryOfPresentIllness"),
                    ('pastHistory', OLD."PastHistory", NEW."PastHistory"),
                    ('examination', OLD."Examination", NEW."Examination"),
                    ('findings', OLD."Findings", NEW."Findings"),
                    ('assessment', OLD."Assessment", NEW."Assessment"),
                    ('treatmentPlan', OLD."TreatmentPlan", NEW."TreatmentPlan"),
                    ('advice', OLD."Advice", NEW."Advice")) AS s(name, was, now)
                WHERE s.was IS DISTINCT FROM s.now
            LOOP
                IF NOT EXISTS (
                    SELECT 1 FROM "EncounterAmendments" a
                    WHERE a."EncounterId" = NEW."Id" AND a."Section" = section.name::citext
                        AND a."Before" IS NOT DISTINCT FROM section.was AND a."After" IS NOT DISTINCT FROM section.now) THEN
                    RAISE EXCEPTION 'The % of a signed consultation changed without an amendment', section.name USING ERRCODE = 'restrict_violation';
                END IF;
            END LOOP;
            RETURN NULL;
        END $$;

        CREATE CONSTRAINT TRIGGER "TR_Encounters_Amended" AFTER UPDATE ON "Encounters" DEFERRABLE INITIALLY DEFERRED
            FOR EACH ROW WHEN (OLD."Status" IN (4, 5)) EXECUTE FUNCTION medicore_amended_encounter();

        CREATE FUNCTION medicore_signed_diagnoses() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
            encounter integer := CASE WHEN TG_OP = 'INSERT' THEN NEW."EncounterId" ELSE OLD."EncounterId" END;
        BEGIN
            IF EXISTS (SELECT 1 FROM "Encounters" e WHERE e."Id" = encounter AND e."Status" IN (4, 5)) THEN
                RAISE EXCEPTION 'The diagnoses of a signed consultation do not change' USING ERRCODE = 'restrict_violation';
            END IF;
            IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
            RETURN NEW;
        END $$;

        CREATE TRIGGER "TR_EncounterDiagnoses_Signed" BEFORE INSERT OR UPDATE OR DELETE ON "EncounterDiagnoses" FOR EACH ROW EXECUTE FUNCTION medicore_signed_diagnoses();

        CREATE FUNCTION medicore_signed_prescription_items() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE
            prescription integer := CASE WHEN TG_OP = 'INSERT' THEN NEW."PrescriptionId" ELSE OLD."PrescriptionId" END;
        BEGIN
            IF EXISTS (SELECT 1 FROM "Prescriptions" p WHERE p."Id" = prescription AND p."SignedAt" IS NOT NULL) THEN
                RAISE EXCEPTION 'A signed prescription does not change' USING ERRCODE = 'restrict_violation';
            END IF;
            IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
            RETURN NEW;
        END $$;

        CREATE TRIGGER "TR_PrescriptionItems_Signed" BEFORE INSERT OR UPDATE OR DELETE ON "PrescriptionItems" FOR EACH ROW EXECUTE FUNCTION medicore_signed_prescription_items();
        """;

    public const string Down = """
        DROP TRIGGER "TR_PrescriptionItems_Signed" ON "PrescriptionItems";
        DROP TRIGGER "TR_EncounterDiagnoses_Signed" ON "EncounterDiagnoses";
        DROP TRIGGER "TR_Encounters_Amended" ON "Encounters";
        DROP TRIGGER "TR_Encounters_Signed" ON "Encounters";
        DROP TRIGGER "TR_EncounterAmendments_AppendOnly" ON "EncounterAmendments";
        DROP TRIGGER "TR_RecordAccesses_AppendOnly" ON "RecordAccesses";
        DROP TRIGGER "TR_AuditLogs_AppendOnly" ON "AuditLogs";
        DROP FUNCTION medicore_signed_prescription_items();
        DROP FUNCTION medicore_signed_diagnoses();
        DROP FUNCTION medicore_amended_encounter();
        DROP FUNCTION medicore_signed_encounter();
        DROP FUNCTION medicore_append_only();
        """;
}
