import { ObjectRegistry } from '../ObjectRegistry';
import { BadgerPlugin } from './BadgerPlugin';
import { BeaverLodgePlugin } from './BeaverLodgePlugin';
import { BeaverPlugin } from './BeaverPlugin';
import { DoePlugin, FawnPlugin, StagPlugin } from './DeerPlugins';
import { DragonflyPlugin } from './DragonflyPlugin';
import { DuckPlugin } from './DuckPlugin';
import { FireflyPlugin } from './FireflyPlugin';
import { FishPlugin } from './FishPlugin';
import {
  BluebellPlugin,
  DaisyPlugin,
  SunflowerPlugin,
  TulipPlugin
} from './FlowerPlugins';
import { FrogPlugin } from './FrogPlugin';
import { GnomeDoorPlugin } from './GnomeDoorPlugin';
import { GnomeWindowPlugin } from './GnomeWindowPlugin';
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
import { ReedPlugin, WaterLilyPlugin } from './WaterPlantPlugins';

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
  // Am und im Wasser
  registry.register(DuckPlugin);
  registry.register(BeaverPlugin);
  registry.register(BeaverLodgePlugin);
  registry.register(FrogPlugin);
  registry.register(FishPlugin);
  registry.register(DragonflyPlugin);
  registry.register(WaterLilyPlugin);
  registry.register(ReedPlugin);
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
  registry.register(GnomeDoorPlugin);
  registry.register(GnomeWindowPlugin);
  return registry;
}
