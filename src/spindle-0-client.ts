import * as path from 'path';
import { workspace, ExtensionContext } from 'vscode';
import {
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
  TransportKind,
} from 'vscode-languageclient/node';

let client: LanguageClient | undefined;

export function startSpindleLsp(context: ExtensionContext): void {
  // Find the spindle-lsp binary from node_modules
  const serverModule = context.asAbsolutePath(
    path.join('node_modules', '@rohal12', 'spindle-lsp', 'dist', 'bin.js')
  );

  const serverOptions: ServerOptions = {
    run: { module: serverModule, transport: TransportKind.stdio, args: ['--stdio'] },
    debug: { module: serverModule, transport: TransportKind.stdio, args: ['--stdio'] },
  };

  const clientOptions: LanguageClientOptions = {
    documentSelector: [{ language: 'twee3-spindle-0' }],
    synchronize: {
      fileEvents: [
        workspace.createFileSystemWatcher('**/*.tw'),
        workspace.createFileSystemWatcher('**/*.twee'),
        workspace.createFileSystemWatcher('**/*.{js,ts,tsx}'),
        workspace.createFileSystemWatcher('**/spindle.config.{yaml,yml,json}'),
      ],
    },
  };

  client = new LanguageClient(
    'spindle-lsp',
    'Spindle Language Server',
    serverOptions,
    clientOptions,
  );

  client.start();
  context.subscriptions.push({ dispose: () => client?.stop() });
}

export function stopSpindleLsp(): Promise<void> | undefined {
  return client?.stop();
}
