import { Module } from "@nestjs/common";
import { AskController, DevController, DocumentsController, HealthController, ItemsController } from "./controllers";
import { ITEMS_STORE, createItemsStore } from "./items.store";

@Module({
  controllers: [HealthController, DocumentsController, AskController, ItemsController, DevController],
  providers: [{ provide: ITEMS_STORE, useFactory: () => createItemsStore() }],
})
export class AppModule {}
