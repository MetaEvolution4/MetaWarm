# Procedimento de Backup e Restauração — MetaWarm

## 1. O que deve ser protegido
1. **PostgreSQL (`metawarm_pgdata`):** Todos os dados de clientes, usuários, números, consentimentos, mensagens, faturas, pagamentos e logs de auditoria.
2. **Sessões Baileys (`metawarm_baileys_sessions`):** Credenciais pareadas dos números conectados via WhatsApp Web Multi-Device.
3. **Variáveis de ambiente (`.env` / Coolify Secrets):** Em especial `ENCRYPTION_KEY` — sem a mesma `ENCRYPTION_KEY`, tokens criptografados no banco não podem ser descriptografados!

---

## 2. Backup Automatizado do PostgreSQL
O script `docker/backup-postgres.sh` executa `pg_dump` compactado com `gzip` e mantém retenção automática (padrão: 14 dias).

### Agendamento via Cron na VPS (diário às 03:00)
```bash
0 3 * * * DATABASE_URL="postgresql://metawarm:SENHA@127.0.0.1:5432/metawarm" BACKUP_DIR="/var/backups/metawarm" RETENTION_DAYS=14 /opt/metawarm/docker/backup-postgres.sh >> /var/log/metawarm-backup.log 2>&1
```

### Backup manual via Docker
```bash
docker exec metawarm_postgres pg_dump -U metawarm -d metawarm | gzip > backups/metawarm_$(date +%Y%m%d_%H%M%S).sql.gz
```

### Backup do volume de sessões Baileys
```bash
docker run --rm -v metawarm_baileys_sessions:/data -v $(pwd)/backups:/backup alpine \
  tar czf /backup/baileys_sessions_$(date +%Y%m%d).tar.gz -C /data .
```

> **Recomendação de Produção:** replique os arquivos de `/var/backups/metawarm` diariamente para armazenamento externo (AWS S3, Cloudflare R2 ou Backblaze B2) usando `rclone` com criptografia.

---

## 3. Procedimento de Restauração (Disaster Recovery)

> **ATENÇÃO:** Nunca execute restauração sobre um banco de produção sem antes gerar um dump de emergência do estado atual e colocar a API e o Worker em modo de manutenção (parados).

1. **Parar escrita (API e Worker):**
   ```bash
   docker compose -f docker-compose.coolify.yml stop api worker
   ```
2. **Criar dump de segurança do estado atual (se acessível):**
   ```bash
   docker exec metawarm_postgres pg_dump -U metawarm -d metawarm | gzip > backups/pre_restore_emergency.sql.gz
   ```
3. **Restaurar o backup escolhido em um banco limpo:**
   ```bash
   gunzip -c backups/metawarm_YYYYMMDD_HHMMSS.sql.gz | docker exec -i metawarm_postgres psql -U metawarm -d metawarm
   ```
4. **Restaurar volume Baileys (se necessário):**
   ```bash
   docker run --rm -v metawarm_baileys_sessions:/data -v $(pwd)/backups:/backup alpine \
     sh -c "rm -rf /data/* && tar xzf /backup/baileys_sessions_YYYYMMDD.tar.gz -C /data"
   ```
5. **Reiniciar API e Worker e validar `/api/health`:**
   ```bash
   docker compose -f docker-compose.coolify.yml up -d api worker
   curl -fsS https://app.seudominio.com.br/api/health
   ```
