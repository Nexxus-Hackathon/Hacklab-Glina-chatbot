import { Module } from "@nestjs/common";
import { AskController, DevController, DocumentsController, FeedbackController, HandoffController, HealthController, ItemsController, VoiceController } from "./controllers";
import { ITEMS_STORE, createItemsStore } from "./items.store";
import { SUPPORT_DESK, SupportDesk } from "./support";

@Module({
  controllers: [HealthController, DocumentsController, AskController, FeedbackController, HandoffController, VoiceController, ItemsController, DevController],
  providers: [
    { provide: ITEMS_STORE, useFactory: () => createItemsStore() },
    // um registro só para a API inteira: o "não sei" do /ask e o /handoff dão o mesmo protocolo para a mesma resposta
    { provide: SUPPORT_DESK, useFactory: () => new SupportDesk() },
  ],
})
export class AppModule {}
