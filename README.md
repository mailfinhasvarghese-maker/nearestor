# Nearestor

Nearestor is a Kerala-focused local-services marketplace.

## Isolated test Worker

The dedicated Cloudflare test Worker is configured through the `test` environment in `wrangler.toml`.

- Worker name: `nearestor-test-api`
- D1 database: `nearestor-test-db`
- R2 bucket: `nearestor-test-provider-images`

Deploy the test environment with `npx wrangler deploy --env test`. Keep production Worker bindings and production data separate from this environment.
