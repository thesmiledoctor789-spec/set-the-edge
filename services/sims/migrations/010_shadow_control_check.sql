-- Development schema normalization; production changes only through Publish.
-- Keep the same true-only invariant without a bare Boolean check expression.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.ledger_shadow_control'::regclass
          AND conname = 'ledger_shadow_control_singleton_check'
          AND contype = 'c'
          AND pg_get_expr(conbin, conrelid) = 'singleton'
    ) THEN
        ALTER TABLE public.ledger_shadow_control
            ADD CONSTRAINT ledger_shadow_control_singleton_true_check
            CHECK (singleton IS TRUE) NOT VALID;
        ALTER TABLE public.ledger_shadow_control
            VALIDATE CONSTRAINT ledger_shadow_control_singleton_true_check;
        ALTER TABLE public.ledger_shadow_control
            DROP CONSTRAINT ledger_shadow_control_singleton_check;
        ALTER TABLE public.ledger_shadow_control
            RENAME CONSTRAINT ledger_shadow_control_singleton_true_check
            TO ledger_shadow_control_singleton_check;
    END IF;
END $$;
