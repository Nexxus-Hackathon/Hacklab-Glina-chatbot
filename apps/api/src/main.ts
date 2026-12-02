import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Quantos proxies ficam na frente da API (na máquina da demo: Caddy e o nginx do front). Com o número certo, o
  // IP de quem pergunta (usado no limite de POST /ask) vem do X-Forwarded-For, e quem pergunta não consegue forjá-lo.
  app.set("trust proxy", Number.parseInt(process.env.TRUST_PROXY ?? "0", 10) || false);
  app.setGlobalPrefix("api");
  app.enableCors();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, "0.0.0.0");
  console.log(`API em http://localhost:${port}/api`);
}
void bootstrap();
