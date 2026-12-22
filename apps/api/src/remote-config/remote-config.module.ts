import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AppRemoteConfigEntity } from "../database/entities";
import { RemoteConfigController } from "./remote-config.controller";
import { RemoteConfigService } from "./remote-config.service";

@Module({
  imports: [TypeOrmModule.forFeature([AppRemoteConfigEntity])],
  controllers: [RemoteConfigController],
  providers: [RemoteConfigService],
})
export class RemoteConfigModule {}
