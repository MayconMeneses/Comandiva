-- O código do aplicativo volta ao login (2026-12-22). As sobras do uso antigo (desligado em 2026-10) saem:
-- sem isto, quem tinha o aplicativo antigo marcado como ligado ficaria trancado para fora.
-- Rodar ANTES de subir a versão nova; a versão anterior ignora estas colunas.
UPDATE `platform_admins` SET `totpEnabled` = false, `totpSecret` = NULL, `totpLastStep` = NULL;--> statement-breakpoint
DELETE FROM `platform_admin_recovery_codes`;
