import { loadConfig } from './config'
import { createLogger } from './logger'
import { createOAuthVerifier } from './oauth'
import { startGatewayServer } from './server'

const logger = createLogger('finance-mcp')

try {
  const config = loadConfig()
  const { oauth, ...rest } = config
  const running = await startGatewayServer({
    logger,
    ...rest,
    ...(oauth ? { oauth: createOAuthVerifier(oauth) } : {}),
  })
  logger.info('gateway.ready', {
    callers: config.callers.map((c) => c.caller),
    oauth: oauth ? { issuer: new URL(oauth.issuer).host, resource: oauth.resource } : false,
    financeApi: new URL(config.financeApiUrl).host,
  })

  const shutdown = (signal: string) => {
    logger.info('gateway.stopping', { signal })
    running.close().then(
      () => process.exit(0),
      () => process.exit(1)
    )
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
} catch (err) {
  // Config messages name the variable, never its value.
  logger.error('gateway.start_failed', { message: (err as Error).message })
  process.exit(1)
}
