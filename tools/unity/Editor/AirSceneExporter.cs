// Copy to a Unity project's Assets/Editor folder. Exports the active selection in local space.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEngine;
using UnityEditor;
using UnityEditor.Animations;
using UnityEditor.SceneManagement;

namespace CocosAir
{
    public static class AirSceneExporter
    {
        [Serializable] class Document
        {
            public int version = 1;
            public List<Item> nodes = new List<Item>();
            public List<Surface> materials = new List<Surface>();
            public List<Motion> clips = new List<Motion>();
            public List<State> states = new List<State>();
            public string initialState;
            public List<string> warnings = new List<string>();
        }
        [Serializable] class Item
        {
            public int parent;
            public string name;
            public float[] position, rotation, scale;
            public float[] positions, normals, tangents, uv, weights, bindPoses;
            public int[] joints, bones;
            public List<Part> parts = new List<Part>();
        }
        [Serializable] class Part { public int[] indices; public int material; }
        [Serializable] class Surface
        {
            public string name, shader, png;
            public float[] color;
            public float metallic, smoothness;
        }
        [Serializable] class Motion
        {
            public string name;
            public List<float> times = new List<float>();
            public List<Track> tracks = new List<Track>();
        }
        [Serializable] class State
        {
            public string name, clip;
            public float speed;
            public bool loop;
            public List<Edge> edges = new List<Edge>();
        }
        [Serializable] class Edge
        {
            public string to;
            public float fade, exitTime;
            public List<Condition> conditions = new List<Condition>();
        }
        [Serializable] class Condition
        {
            public string name, mode;
            public float threshold;
        }
        static void ExportController(GameObject root, Document data)
        {
            var animator = root.GetComponent<Animator>();
            if (!animator || !animator.runtimeAnimatorController) return;
            var controller = animator.runtimeAnimatorController as AnimatorController;
            if (!controller || controller.layers.Length != 1)
            {
                data.warnings.Add("Animator requires a single concrete controller layer; exported clips only");
                return;
            }
            var machine = controller.layers[0].stateMachine;
            if (!machine.defaultState || machine.stateMachines.Length > 0 || machine.anyStateTransitions.Length > 0 ||
                machine.states.Any(c => !(c.state.motion is AnimationClip) || c.state.speedParameterActive))
            {
                data.warnings.Add("Nested, procedural or blended controller; exported clips only");
                return;
            }
            data.initialState = machine.defaultState.name;
            foreach (var child in machine.states)
            {
                var source = child.state;
                var clip = (AnimationClip)source.motion;
                var state = new State { name = source.name, clip = clip.name, speed = source.speed, loop = clip.isLooping };
                foreach (var transition in source.transitions)
                {
                    if (transition.mute) continue;
                    if (!transition.destinationState || transition.offset != 0 || transition.solo)
                    {
                        data.warnings.Add(source.name + ": unsupported exit, offset or solo transition");
                        continue;
                    }
                    var edge = new Edge {
                        to = transition.destinationState.name,
                        fade = transition.hasFixedDuration ? transition.duration : transition.duration * clip.length,
                        exitTime = transition.hasExitTime ? transition.exitTime : -1
                    };
                    foreach (var c in transition.conditions)
                        edge.conditions.Add(new Condition { name = c.parameter, mode = c.mode.ToString(), threshold = c.threshold });
                    state.edges.Add(edge);
                }
                data.states.Add(state);
            }
        }
        [Serializable] class Track
        {
            public int node;
            public List<float> position = new List<float>(), rotation = new List<float>(), scale = new List<float>();
        }

        static float[] XYZ(Vector3 v) => new[] { v.x, v.y, v.z };
        static float[] XYZW(Quaternion q) => new[] { q.x, q.y, q.z, q.w };

        [MenuItem("Tools/Cocos AIR/Export selected hierarchy")]
        static void Export()
        {
            var root = Selection.activeGameObject;
            if (!root) throw new InvalidOperationException("Select a scene root or prefab.");
            string path = EditorUtility.SaveFilePanel("AIR interchange", "", root.name, "json");
            if (string.IsNullOrEmpty(path)) return;
            var data = new Document();
            var nodes = root.GetComponentsInChildren<Transform>(true);
            var ids = nodes.Select((node, index) => new { node, index }).ToDictionary(x => x.node, x => x.index);
            var surfaces = new Dictionary<Material, int>();
            foreach (var t in nodes)
            {
                var item = new Item { parent = t == root.transform ? -1 : ids[t.parent], name = t.name,
                    position = XYZ(t.localPosition), rotation = XYZW(t.localRotation), scale = XYZ(t.localScale) };
                data.nodes.Add(item);
                if (!t.gameObject.activeSelf) data.warnings.Add(t.name + ": activation state not exported");
                foreach (var component in t.GetComponents<Component>())
                    if (component && !(component is Transform || component is MeshFilter ||
                        component is MeshRenderer || component is SkinnedMeshRenderer))
                        data.warnings.Add(t.name + ": component settings omitted: " + component.GetType().Name);
                var skin = t.GetComponent<SkinnedMeshRenderer>();
                var renderer = skin ? (Renderer)skin : t.GetComponent<MeshRenderer>();
                if (!renderer) continue;
                var mesh = skin ? skin.sharedMesh : t.GetComponent<MeshFilter>()?.sharedMesh;
                if (!mesh || !mesh.isReadable) throw new InvalidOperationException(t.name + ": missing or unreadable mesh");
                if (mesh.blendShapeCount > 0) data.warnings.Add(mesh.name + ": blend shapes omitted");
                item.positions = mesh.vertices.SelectMany(XYZ).ToArray();
                item.normals = mesh.normals.SelectMany(XYZ).ToArray();
                item.tangents = mesh.tangents.SelectMany(v => new[] {v.x, v.y, v.z, v.w}).ToArray();
                item.uv = mesh.uv.SelectMany(v => new[] {v.x, v.y}).ToArray();
                if (skin && skin.bones.Length > 0)
                {
                    foreach (var count in mesh.GetBonesPerVertex())
                        if (count > 4) throw new InvalidOperationException(mesh.name + ": more than four weights");
                    item.bones = skin.bones.Select(b => ids[b]).ToArray();
                    item.bindPoses = mesh.bindposes.SelectMany(m => Enumerable.Range(0, 16).Select(i => m[i])).ToArray();
                    var weights = mesh.boneWeights;
                    item.joints = weights.SelectMany(b => new[] {b.boneIndex0,b.boneIndex1,b.boneIndex2,b.boneIndex3}).ToArray();
                    item.weights = weights.SelectMany(b => new[] {b.weight0,b.weight1,b.weight2,b.weight3}).ToArray();
                }
                var materials = renderer.sharedMaterials;
                for (int s = 0; s < mesh.subMeshCount; s++)
                {
                    if (mesh.GetTopology(s) != MeshTopology.Triangles) throw new InvalidOperationException(mesh.name + ": expected triangles");
                    var mat = s < materials.Length ? materials[s] : null;
                    int slot = -1;
                    if (mat && !surfaces.TryGetValue(mat, out slot))
                    {
                        slot = data.materials.Count;
                        surfaces.Add(mat, slot);
                        var c = mat.HasProperty("_BaseColor") ? mat.GetColor("_BaseColor") :
                            mat.HasProperty("_Color") ? mat.GetColor("_Color") : Color.white;
                        var surface = new Surface { name = mat.name, shader = mat.shader.name,
                            color = new[] {c.linear.r,c.linear.g,c.linear.b,c.a},
                            metallic = mat.HasProperty("_Metallic") ? mat.GetFloat("_Metallic") : 0,
                            smoothness = mat.HasProperty("_Smoothness") ? mat.GetFloat("_Smoothness") :
                                mat.HasProperty("_Glossiness") ? mat.GetFloat("_Glossiness") : .5f };
                        if (mat.mainTexture)
                        {
                            var tex = mat.mainTexture as Texture2D;
                            if (!tex || !tex.isReadable) data.warnings.Add(mat.name + ": unreadable base texture");
                            else
                            {
                                var copy = new Texture2D(tex.width, tex.height, TextureFormat.RGBA32, false);
                                try
                                {
                                    copy.SetPixels32(tex.GetPixels32());
                                    copy.Apply();
                                    surface.png = Convert.ToBase64String(copy.EncodeToPNG());
                                }
                                finally { UnityEngine.Object.DestroyImmediate(copy); }
                            }
                        }
                        data.materials.Add(surface);
                    }
                    item.parts.Add(new Part { indices = mesh.GetIndices(s), material = slot });
                }
            }
            ExportController(root, data);
            foreach (var clip in AnimationUtility.GetAnimationClips(root).Distinct())
            {
                if (clip.length <= 0) continue;
                var motion = new Motion { name = clip.name };
                var preview = EditorSceneManager.NewPreviewScene();
                try
                {
                    var holder = new GameObject("AIR animation sampling");
                    holder.SetActive(false);
                    UnityEngine.SceneManagement.SceneManager.MoveGameObjectToScene(holder, preview);
                    var clone = UnityEngine.Object.Instantiate(root, holder.transform, false);
                    var transforms = clone.GetComponentsInChildren<Transform>(true);
                    if (transforms.Length != nodes.Length) throw new InvalidOperationException("Hierarchy changed during sampling");
                    for (int i = 0; i < nodes.Length; i++) motion.tracks.Add(new Track { node = i });
                    int steps = Mathf.Max(1, Mathf.CeilToInt(clip.length * clip.frameRate));
                    for (int frame = 0; frame <= steps; frame++)
                    {
                        float time = clip.length * frame / steps;
                        clip.SampleAnimation(clone, time);
                        motion.times.Add(time);
                        for (int i = 0; i < nodes.Length; i++)
                        {
                            var transform = transforms[i];
                            motion.tracks[i].position.AddRange(XYZ(transform.localPosition));
                            motion.tracks[i].rotation.AddRange(XYZW(transform.localRotation));
                            motion.tracks[i].scale.AddRange(XYZ(transform.localScale));
                        }
                    }
                    data.clips.Add(motion);
                }
                finally { EditorSceneManager.ClosePreviewScene(preview); }
            }
            File.WriteAllText(path, JsonUtility.ToJson(data));
            Debug.Log("Exported " + data.nodes.Count + " nodes, " + data.warnings.Count + " warnings: " + path);
        }
    }
}
