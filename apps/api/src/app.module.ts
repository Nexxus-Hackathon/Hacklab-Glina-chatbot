import { Logger, Module } from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AskController, DevController, DocumentsController, FeedbackController, HandoffController, HealthController, InsightsController, ItemsController, VoiceController } from "./controllers";
import { ASK_ENGINE, AskEngine } from "./ia/engine";
import { incidentIaClientFromEnv } from "./ia/incident";
import { ComplianceInsights, INSIGHTS } from "./insights";
import { IncidentController } from "./incident.controller";
import { ITEMS_STORE, createItemsStore } from "./items.store";
import { ROUTE_LIMITS, RouteLimits } from "./rate-limit";
import { SecurityInterceptor, securityMiddleware } from "./security/http";
import { INCIDENT_SERVICE, IncidentService } from "./security/incident";
import { SECURITY_MONITOR, SecurityMonitor } from "./security/monitor";
import { SUPPORT_DESK, SupportDesk } from "./support";
import { ElevenLabsVoice, SPOKEN_ANSWERS, SpokenAnswers, VOICE_AUDIO_LIMIT, VOICE_SERVICE } from "./voice";

const voiceLogger = new Logger("Voice");

@Module({
  controllers: [HealthController, DocumentsController, AskController, FeedbackController, HandoffController, InsightsController, VoiceController, ItemsController, DevController, IncidentController],
  providers: [
    { provide: ITEMS_STORE, useFactory: () => createItemsStore() },
    // um registro só para a API inteira: o "não sei" do /ask e o /handoff dão o mesmo protocolo para a mesma resposta
    { provide: SUPPORT_DESK, useFactory: () => new SupportDesk() },
    // um painel só: o /ask conta e o /insights lê as mesmas contagens
    { provide: INSIGHTS, useFactory: () => new ComplianceInsights() },
    // um monitor só: o status e a URL do middleware e a recusa do /ask contam na mesma janela do IP
    { provide: SECURITY_MONITOR, useFactory: () => new SecurityMonitor() },
    {
      provide: INCIDENT_SERVICE,
      inject: [SECURITY_MONITOR],
      useFactory: (monitor: SecurityMonitor) => new IncidentService({ monitor, client: incidentIaClientFromEnv() }),
    },
    { provide: ROUTE_LIMITS, useFactory: () => new RouteLimits() },
    // um motor só: o circuit breaker da IA vale para a API inteira (LLM_ENABLED, IA_URL, IA_TIMEOUT_MS)
    { provide: ASK_ENGINE, useFactory: () => AskEngine.fromEnv() },
    // uma lista só: o /ask anota o texto falado de cada resposta e o /voice/speak só lê o que está nela
    { provide: SPOKEN_ANSWERS, useFactory: () => new SpokenAnswers() },
    // o serviço de voz, só com ELEVENLABS_API_KEY; sem a chave, as rotas de voz respondem 501
    { provide: VOICE_SERVICE, useFactory: () => ElevenLabsVoice.fromEnv(process.env, (line) => voiceLogger.log(line)) ?? null },
    { provide: APP_INTERCEPTOR, useClass: SecurityInterceptor },
  ],
})
export class AppModule {}

/** O que main.ts faz na aplicação antes de ouvir a porta. Separado para o teste subir a API do mesmo jeito. */
export function configureApp(app: NestExpressApplication): void {
  // Quantos proxies ficam na frente da API (na máquina da demo: Caddy e o nginx do front). Com o número certo, o
  // IP de quem pergunta (usado nos limites e nos eventos de segurança) vem do X-Forwarded-For, e quem pergunta não
  // consegue forjá-lo.
  app.set("trust proxy", Number.parseInt(process.env.TRUST_PROXY ?? "0", 10) || false);
  // antes das rotas: vale também para caminho que não existe (varredura)
  app.use(securityMiddleware(app.get<SecurityMonitor>(SECURITY_MONITOR)));
  // antes do leitor de áudio: o 413 dele também sai com os cabeçalhos de CORS
  app.enableCors();
  // o áudio da pergunta falada (POST /voice/transcribe) chega inteiro, em bytes; maior que o limite, 413. Corpo
  // comprimido não é aceito: um arquivo pequeno não vira 1 MB na memória
  app.useBodyParser("raw", { type: "audio/webm", limit: VOICE_AUDIO_LIMIT, inflate: false });
  app.setGlobalPrefix("api");
}
