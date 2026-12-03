import { ObjectRegistry } from '../ObjectRegistry';
import { BadgerPlugin } from './BadgerPlugin';
import { DoePlugin, FawnPlugin, StagPlugin } from './DeerPlugins';
import { FireflyPlugin } from './FireflyPlugin';
import {
  BluebellPlugin,
  DaisyPlugin,
  SunflowerPlugin,
  TulipPlugin
} from './FlowerPlugins';
import { IvyPlugin } from './IvyPlugin';
import { LianaPlugin } from './LianaPlugin';
import { MolePlugin } from './MolePlugin';
import { MossPlugin } from './MossPlugin';
import {
  ChanterellePlugin,
  MushroomPlugin,
  PorciniPlugin
} from './MushroomPlugin';
import { OwlPlugin } from './OwlPlugin';
import { RabbitPlugin } from './RabbitPlugin';
import { SparrowPlugin } from './SparrowPlugin';
import { SquirrelPlugin } from './SquirrelPlugin';
import {
  BasaltPlugin,
  GranitePlugin,
  LimestonePlugin,
  QuartzPlugin,
  SandstonePlugin
} from './StonePlugins';
import { TreeMushroomPlugin } from './TreeMushroomPlugin';

/**
 * Registriert alle Standard-Baukasten-Module nach Kategorien geordnet.
 * Um später eigene Objekte hinzuzufügen, einfach ein neues Plugin erstellen und hier ergänzen!
 */
export function createDefaultObjectRegistry(): ObjectRegistry {
  const registry = new ObjectRegistry();
  // Tiere
  registry.register(OwlPlugin);
  registry.register(SparrowPlugin);
  registry.register(SquirrelPlugin);
  registry.register(RabbitPlugin);
  registry.register(BadgerPlugin);
  registry.register(MolePlugin);
  registry.register(FawnPlugin);
  registry.register(DoePlugin);
  registry.register(StagPlugin);
  // Pilze
  registry.register(MushroomPlugin);
  registry.register(ChanterellePlugin);
  registry.register(PorciniPlugin);
  registry.register(TreeMushroomPlugin);
  // Pflanzen
  registry.register(LianaPlugin);
  registry.register(IvyPlugin);
  registry.register(MossPlugin);
  registry.register(BluebellPlugin);
  registry.register(SunflowerPlugin);
  registry.register(TulipPlugin);
  registry.register(DaisyPlugin);
  // Steine
  registry.register(GranitePlugin);
  registry.register(BasaltPlugin);
  registry.register(SandstonePlugin);
  registry.register(LimestonePlugin);
  registry.register(QuartzPlugin);
  // Magie
  registry.register(FireflyPlugin);
  return registry;
}
