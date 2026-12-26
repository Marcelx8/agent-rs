// The same list as RECIPES in comfy.rs, for menus that open before ComfyUI has been asked anything.
export interface RecipeName {
  id: string;
  label: string;
  /** Said in the Ctrl+K box and by voice, for the ones that are there. */
  ask?: string;
  words: string;
  /** Works on a picture of yours. */
  picture?: boolean;
}
export const RECIPES: RecipeName[] = [
  { id: "picture-fast", label: "Picture, fast", ask: "Make a picture", words: "image generate comfyui z-image draw art" },
  { id: "picture", label: "Picture with your LoRAs", ask: "Make a picture with your LoRAs", words: "image generate comfyui sdxl style lora" },
  { id: "picture-flux", label: "Picture with FLUX", ask: "Make a picture with FLUX", words: "image generate comfyui flux dev lora realistic" },
  { id: "change-picture", label: "Change a picture", ask: "Change a picture", words: "image edit comfyui flux", picture: true },
  { id: "photo-3d", label: "Photo to 3D", ask: "Turn a photo into 3D", words: "image model glb comfyui pixal mesh", picture: true },
  { id: "photo-3d-trellis", label: "Photo to 3D, TRELLIS.2", words: "image model glb comfyui mesh", picture: true },
  { id: "song", label: "Song", ask: "Make a song", words: "music sound sing lyrics comfyui ace" },
];
