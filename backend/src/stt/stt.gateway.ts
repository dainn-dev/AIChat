import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { IncomingMessage, Server } from 'http';
import { Duplex } from 'stream';
import { WebSocketServer } from 'ws';
import { SttRelayService } from './stt-relay.service';

export const STT_STREAM_PATH = '/v1/stt/stream';
/** 64 kB: a 100 ms PCM frame is 3.2 kB; anything far larger is abuse. */
const MAX_FRAME_BYTES = 64 * 1024;

/**
 * Mounts the speech relay WebSocket on the app's HTTP server, so it shares
 * the port, TLS termination and CORS front of the REST API. Authentication
 * is the first message (browsers cannot set headers on a WebSocket).
 */
@Injectable()
export class SttGateway
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(SttGateway.name);
  private wss?: WebSocketServer;
  private server?: Server;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly relay: SttRelayService,
  ) {}

  onApplicationBootstrap(): void {
    const server = this.adapterHost.httpAdapter?.getHttpServer() as
      | Server
      | undefined;
    if (!server) return;
    this.server = server;
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_FRAME_BYTES,
    });
    this.wss.on('connection', (socket) => this.relay.handle(socket));
    server.on('upgrade', this.onUpgrade);
  }

  async onApplicationShutdown(): Promise<void> {
    this.server?.off('upgrade', this.onUpgrade);
    await this.relay.closeAll();
    this.wss?.close();
  }

  private readonly onUpgrade = (
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void => {
    const path = (req.url ?? '').split('?')[0];
    if (path !== STT_STREAM_PATH || !this.wss) {
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) =>
      this.wss!.emit('connection', ws, req),
    );
  };
}
