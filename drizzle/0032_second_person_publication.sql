-- Publication needs two people. The service refuses when the reviewer whose
-- verification made the record publishable also publishes it; this repeats the
-- rule in the database so a direct write cannot bypass it. The check only bites
-- when a verification is on record, so a record with no verification is left to
-- the service-level requirement rather than being silently allowed.
CREATE OR REPLACE FUNCTION "caravan_assert_second_person_publication"() RETURNS trigger AS $$
DECLARE
  verifier uuid;
BEGIN
  IF NEW."to_status" = 'published' AND NEW."actor_type" = 'user' AND NEW."actor_user_id" IS NOT NULL THEN
    SELECT v."reviewer_user_id" INTO verifier
    FROM "opportunity_verifications" v
    WHERE v."opportunity_id" = NEW."opportunity_id" AND v."outcome" = 'verified'
    ORDER BY v."created_at" DESC
    LIMIT 1;

    IF verifier IS NOT NULL AND verifier = NEW."actor_user_id" THEN
      RAISE EXCEPTION 'opportunity % cannot be published by the reviewer who verified it', NEW."opportunity_id" USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER "opportunity_status_history_second_person_publication"
BEFORE INSERT ON "opportunity_status_history"
FOR EACH ROW EXECUTE FUNCTION "caravan_assert_second_person_publication"();
