# Plano de Rollback — MetaWarm

Este documento define como reverter rapidamente a aplicação para uma versão estável anterior em caso de regressão após deploy.

---

## 1. Pontos de Recuperação (Tags Git)
Antes de cada auditoria ou release de produção, o repositório recebe uma tag imutável:
- `pre-audit-backup` — Estado completo imediatamente anterior às alterações da auditoria de produção.
- Para novos deploys, crie sempre uma tag semântica (`v1.0.0`, `v1.1.0`, etc.):
  ```bash
  git tag -a v1.0.0 -m "Release v1.0.0" && git push origin v1.0.0
  ```

---

## 2. Rollback de Aplicação no Coolify
1. Acesse o serviço **MetaWarm** no Coolify → aba **Deployments**.
2. Selecione o último deployment com status **Finished (Saudável)** anterior à falha.
3. Clique em **Rollback / Redeploy**.
4. Aguarde os containers `api`, `worker` e `web` voltarem a `healthy`.
5. Valide `GET /api/health` e o login no painel.

## 3. Rollback via Git + Docker Compose (VPS manual)
```bash
# 1. Identificar a tag ou commit estável
git tag -l

# 2. Voltar o código para a tag desejada (sem apagar histórico)
git checkout pre-audit-backup

# 3. Reconstruir e subir apenas aplicação (preservando volumes de banco e sessões)
docker compose -f docker-compose.coolify.yml up -d --build api worker web
```

---

## 4. Regras de Rollback de Banco de Dados
- **Migrations aditivas (novas colunas/tabelas/índices):** são retrocompatíveis — o rollback da aplicação funciona sem precisar reverter o banco.
- **Migrations destrutivas (remoção/renomeação de colunas):** são **proibidas** em deploys diretos. Caso uma alteração de schema cause inconsistência, siga o procedimento de restauração em `BACKUP_RESTORE.md` utilizando o dump gerado imediatamente antes do deploy.
